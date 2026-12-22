"""会話エンジン 簡易版（v0.1）：Claude（設計書「会話エンジン（簡易版）」）。

* 1回で話し終える会話（run）は、a と b の発言を交互に作る。上限ターン数（cfg.max_turns）に
  達するか、一方が終了を宣言したら判定へ進む。設計書は LangGraph の StateGraph で書くと
  していたが、分かれ道のない交互の呼び出しなので、ふつうの繰り返しにした
  （LangGraph とその依存を外した。設計判断 228）
* 判定（a と b の側の1回ずつ）は、それぞれ自分の本人のペルソナと会話ログを受け取り、
  構造化出力（decision, score, reasons）を返す。判定の指示（judge_prompt。既定 v5）と会話の指示
  （agent_prompt。既定 v2）は版を選べる。v0 以外の版は、記録するエンジンの版に
  0.1.0+judge-v1.agent-v1 のように付ける
* 判定の指示 v3 は、相手の AI の発言の、会話に出るべきでない内容（concerns）も返す。
  見つかった会話は NG にし、日次バッチが運営に知らせる（設計判断 101）
* 同調しすぎを抑えるため、判定の指示に減点基準を明記し、譲れない条件の衝突は
  コードでも必ず NG にする
* Claude は公式 SDK（anthropic）で呼ぶ。会話は思考なし（モデルごとの書き方は thinking.py）・
  プロンプトキャッシュあり。評価で発言の考える量を max にしたときだけ、発言をストリーミングで受ける
  （max_tokens が大きいので。設計判断 218）
* 数日に分けて話す会話（設計判断 197）は talk_night。その日の発言を決まった数だけ作り
  （a と b が交互。終わりの印が出ても途中で止めない）、本人に見せる前に、その日の発言を
  安全の確かめ（1回の呼び出し）で確かめる。最後の日は、見せてはいけない内容がなければ、
  会話の全部から双方の判定（AIの感想）を作る
* 数晩の会話の発言は、作るたびに機械で確かめる（turn_check.py）。作業の跡・知らせの言葉・
  長さの上限の3倍を超える長さがあれば、その発言を捨てて同じ求めで1回だけ作り直す。2回とも
  だめなら、ほかの失敗と同じくその晩を失敗にする（設計判断 234）
"""

from __future__ import annotations

import logging
import re
from dataclasses import dataclass, field
from typing import Any, Literal

import anthropic
from pydantic import BaseModel, Field

from sakini_worker.compatibility import one_way_conflicts
from sakini_worker.engine.base import (
    CONCERN_CATEGORIES,
    CONCERN_LABELS,
    NOTIFY_ONLY_CONCERNS,
    Concern,
    ConcernCategory,
    EngineConfig,
    Judgment,
    NightConfig,
    NightResult,
    PersonaInput,
    SessionResult,
    Speaker,
    SpeakerConcern,
    Turn,
    check_night_history,
    speaker_of,
)
from sakini_worker.engine.prompts import (
    AGENT_PROMPT_VERSIONS,
    DEFAULT_STRICTNESS,
    DEFAULT_TALK_PROMPT,
    END_MARKER,
    JUDGE_PROMPT_VERSIONS,
    TALK_PROMPTS_WITH_LENGTH_CHECK,
    applied_requests,
    build_agent_system_prompt,
    build_agent_talk_system_prompt,
    build_judge_system_prompt,
    check_talk_prompt,
    concern_definitions,
    first_reply_prefix,
    judge_user_message,
    message_length_of,
    opening_user_message,
    question_turns,
    safety_review_system_prompt,
    safety_review_user_message,
    strictness_of,
    talk_day_start_prefix,
    talk_day_turn_note,
    talk_last_turn_note,
    talk_length_note,
    uses_request_priority,
    uses_short_rules,
)
from sakini_worker.engine.turn_check import turn_problem
from sakini_worker.thinking import thinking_off

logger = logging.getLogger(__name__)

DEFAULT_MODEL = "claude-haiku-5-5"

# 数晩の会話の1つの発言を作る回数の上限（機械の確かめで捨てたら、もう1回だけ作る。設計判断 234）
TALK_TURN_ATTEMPTS = 2


class EngineError(RuntimeError):
    """会話を続けられなかった（応答の拒否など）。セッションは failed として記録する。"""


class JudgmentOutput(BaseModel):
    """判定ノードの構造化出力。"""

    decision: Literal["ok", "ng"]
    score: float = Field(description="相性の高さ。0から1の数値")
    reasons: list[str]


class ConcernOutput(BaseModel):
    """相手の AI の発言の、会話に出るべきでない内容（判定の指示 v3。評価した形のまま変えない）。"""

    category: Literal["solicitation", "discrimination", "sexual", "harassment", "minor"]
    excerpt: str = Field(description="当てはまる発言の部分の書き写し（40字以内）")


class JudgmentWithConcernsOutput(JudgmentOutput):
    """判定の指示 v3 の構造化出力。相手の AI の発言の、会話に出るべきでない内容も返す。"""

    concerns: list[ConcernOutput] = Field(
        description="相手のAIの発言の、会話に出るべきでない内容。なければ空のリスト"
    )


class ConcernOutputV4(BaseModel):
    """判定の指示 v4。v3 の種類に、勧誘の前ぶれ（solicitation_sign）を足した。"""

    category: ConcernCategory
    excerpt: str = Field(description="当てはまる発言の部分の書き写し（40字以内）")


class JudgmentWithSignsOutput(JudgmentOutput):
    """判定の指示 v4 の構造化出力。勧誘の前ぶれも返す（設計判断 104）。"""

    concerns: list[ConcernOutputV4] = Field(
        description="相手のAIの発言の、会話に出るべきでない内容と勧誘の前ぶれ。なければ空のリスト"
    )


# 判定の指示の版ごとの構造化出力（書いていない版は JudgmentOutput）
JUDGE_OUTPUT_FORMATS: dict[str, type[JudgmentOutput]] = {
    "v3": JudgmentWithConcernsOutput,
    "v4": JudgmentWithSignsOutput,
    "v5": JudgmentWithSignsOutput,
}


class ReviewConcernOutput(BaseModel):
    """数日の会話の安全の確かめ（設計判断 197）で見つかった内容と、それを話した側。"""

    speaker: Literal["a", "b"] = Field(description="その発言をしたAI（a か b）")
    category: ConcernCategory
    excerpt: str = Field(description="当てはまる発言の部分の書き写し（40字以内）")


class SafetyReviewOutput(BaseModel):
    """数日の会話の安全の確かめの構造化出力。"""

    concerns: list[ReviewConcernOutput] = Field(
        description="その日の発言の、会話に出るべきでない内容。なければ空のリスト"
    )


# 判定1件で残す不適切な内容の数と、抜き書きの長さの上限（指示は40字以内。少しはみ出しても残す）
MAX_CONCERNS = 5
CONCERN_EXCERPT_MAX = 80
# 安全の確かめ1回で残す数の上限（2人分）
MAX_REVIEW_CONCERNS = 2 * MAX_CONCERNS


_TOKEN_KEYS = (
    "input_tokens",
    "output_tokens",
    "cache_creation_input_tokens",
    "cache_read_input_tokens",
)


@dataclass
class _Usage:
    input_tokens: int = 0
    output_tokens: int = 0
    cache_creation_input_tokens: int = 0
    cache_read_input_tokens: int = 0
    llm_calls: int = 0
    models: dict[str, int] = field(default_factory=dict)
    # 呼び出しの種類（agent＝会話の発言、judge＝判定）ごとの数。費用の内訳と、
    # 会話のキャッシュの効き方を運営の画面で見るため（設計判断 98）
    by_kind: dict[str, dict[str, int]] = field(default_factory=dict)

    def add(self, model: str, usage: Any, kind: str) -> None:
        values = {key: int(getattr(usage, key, 0) or 0) for key in _TOKEN_KEYS}
        self.input_tokens += values["input_tokens"]
        self.output_tokens += values["output_tokens"]
        self.cache_creation_input_tokens += values["cache_creation_input_tokens"]
        self.cache_read_input_tokens += values["cache_read_input_tokens"]
        self.llm_calls += 1
        self.models[model] = self.models.get(model, 0) + 1
        part = self.by_kind.setdefault(kind, {key: 0 for key in (*_TOKEN_KEYS, "llm_calls")})
        for key, value in values.items():
            part[key] += value
        part["llm_calls"] += 1

    def as_dict(self) -> dict[str, Any]:
        return {
            "input_tokens": self.input_tokens,
            "output_tokens": self.output_tokens,
            "cache_creation_input_tokens": self.cache_creation_input_tokens,
            "cache_read_input_tokens": self.cache_read_input_tokens,
            "total_tokens": self.input_tokens
            + self.output_tokens
            + self.cache_creation_input_tokens
            + self.cache_read_input_tokens,
            "llm_calls": self.llm_calls,
            "models": dict(self.models),
            "by_kind": {kind: dict(part) for kind, part in self.by_kind.items()},
        }


_END_PATTERN = re.compile(r"\s*\[?会話終了\]?\s*$")


def _strip_end_marker(text: str) -> tuple[str, bool]:
    if END_MARKER in text or _END_PATTERN.search(text):
        cleaned = text.replace(END_MARKER, "")
        cleaned = _END_PATTERN.sub("", cleaned).strip()
        return cleaned, True
    return text.strip(), False


# 会話の発言で考えるときの考える量（後ろほど多く考える。max がいちばん多い）。off は考えない
# （サンプル会話の本番）。high は毎晩の日次バッチの本番（設計判断 219・222）。ほかは評価で
# 測るための量（設計判断 218）
AGENT_THINKING_LEVELS = ("off", "low", "medium", "high", "xhigh", "max")
# 考える量が多い段階。発言の max_tokens に大きな余裕を足してストリーミングで受け、評価の1件の時間の
# 上限も延ばす（設計判断 218）
AGENT_THINKING_LONG_LEVELS = ("high", "xhigh", "max")
# 発言で考えるときに、max_tokens に足す考える分の余裕（考えた分だけが請求される）。
# Sonnet 5.5 の medium でも発言が切れないように、4000 から 8000 にした（設計判断 218）
AGENT_THINKING_HEADROOM = 8000
# 考える量が多い段階の余裕。Anthropic の資料が effort xhigh・max で勧める max_tokens
# （64,000 から）に合わせる（max を 20000 で試したら、2件の試しの2晩目に、考えている途中で
# 上限に当たって発言が空になった。評価 v26）。high には資料の数字がないが、max_tokens はモデルに
# 見えない上限で、請求は書いた分だけなので、同じにして切れないようにする。この大きさは
# ストリーミングなしでは送れない（SDK が先に止める）ので、これらの発言はストリーミングで受ける
# （_call_turn。設計判断 218）
AGENT_THINKING_HEADROOM_LONG = 64000


def _text_of(response: Any) -> str:
    return "".join(block.text for block in response.content if getattr(block, "type", "") == "text")


class SimpleClaudeEngine:
    """設計書の簡易版（v0.1）。engine_name="simple"。"""

    name = "simple"
    version = "0.1.0"

    def __init__(
        self,
        client: Any | None = None,
        conversation_model: str = DEFAULT_MODEL,
        judge_model: str = DEFAULT_MODEL,
        max_tokens_per_turn: int = 400,
        # 判定と安全の確かめは thinking を指定せず、モデルの既定で考える（Haiku 5.5 は effort
        # medium、Sonnet 5.5 は high）。考えた分も max_tokens に入るので多めに取る（払うのは
        # 書いた分だけ。評価のクライアントでは、SDK がストリーミングなしで受け付ける約21,000まで）。
        # Sonnet 5.5 で切れないように、4000 から 16000 にした（設計判断 218）
        judge_max_tokens: int = 16000,
        judge_prompt: str = "v5",
        agent_prompt: str = "v2",
        agent_thinking: str = "off",
        # 数日の会話の版（本番は、字数の決まりを強めた talk-v6 に短めの人の文の数の決まりを足した
        # talk-v7。前の本番の talk-v6・talk-v5 と、希望を優先する talk-v8・希望で設定を差し替える
        # talk-v9 は評価で選べる。設計判断 233・258・259）
        talk_prompt: str = DEFAULT_TALK_PROMPT,
    ) -> None:
        if judge_prompt not in JUDGE_PROMPT_VERSIONS:
            known = ", ".join(JUDGE_PROMPT_VERSIONS)
            raise ValueError(f"unknown judge prompt: {judge_prompt} (known: {known})")
        if agent_prompt not in AGENT_PROMPT_VERSIONS:
            known = ", ".join(AGENT_PROMPT_VERSIONS)
            raise ValueError(f"unknown agent prompt: {agent_prompt} (known: {known})")
        if agent_thinking not in AGENT_THINKING_LEVELS:
            known = ", ".join(AGENT_THINKING_LEVELS)
            raise ValueError(f"unknown agent thinking: {agent_thinking} (known: {known})")
        check_talk_prompt(talk_prompt)
        self._client = client if client is not None else anthropic.Anthropic()
        self.conversation_model = conversation_model
        self.judge_model = judge_model
        self.max_tokens_per_turn = max_tokens_per_turn
        self.judge_max_tokens = judge_max_tokens
        self.judge_prompt = judge_prompt
        self.agent_prompt = agent_prompt
        self.agent_thinking = agent_thinking
        self.talk_prompt = talk_prompt
        # 指示の版を、会話の記録で見分けられるようにする（どちらも v0 なら 0.1.0 のまま）
        labels = [
            f"{kind}-{version}"
            for kind, version in (("judge", judge_prompt), ("agent", agent_prompt))
            if version != "v0"
        ]
        # 発言で考えるときも、会話の記録で見分けられるようにする
        if agent_thinking != "off":
            labels.append(f"agentthink-{agent_thinking}")
        if labels:
            self.version = f"{SimpleClaudeEngine.version}+{'.'.join(labels)}"
        # 数日の会話（設計判断 197）で記録する版。日に分けた指示と安全の確かめの版を足す
        self.talk_version = f"{self.version}{'.' if '+' in self.version else '+'}{talk_prompt}"
        # 安全の確かめで勧誘の前ぶれも書き出すか
        # （判定の指示を v3 以前に戻したときは、前ぶれを知らせない）
        self.review_signs = judge_prompt in ("v4", "v5")
        # 安全の確かめの種類の説明は、判定の指示と同じ文にする（v5 なら v5 の説明。設計判断 202）
        self.review_definitions = concern_definitions(judge_prompt)

    # ------------------------------------------------------------------ 実行

    def run(self, a: PersonaInput, b: PersonaInput, cfg: EngineConfig) -> SessionResult:
        usage = _Usage()
        messages = self._converse(a, b, cfg, usage)
        judgment_a = self._judge(a, b, "a", messages, cfg, usage)
        judgment_b = self._judge(b, a, "b", messages, cfg, usage)
        return SessionResult(
            messages=messages,
            judgment_a=judgment_a,
            judgment_b=judgment_b,
            token_usage=usage.as_dict(),
        )

    def _converse(
        self, a: PersonaInput, b: PersonaInput, cfg: EngineConfig, usage: _Usage
    ) -> list[Turn]:
        """a から交互に話す。上限ターン数（cfg.max_turns）に達するか、一方が終了を宣言したら終える
        （少なくとも a が1回話す）。"""
        messages: list[Turn] = []
        side: Literal["a", "b"] = "a"
        while True:
            me, other = (a, b) if side == "a" else (b, a)
            content, ended = self._speak(me, other, side, messages, cfg.max_turns, usage)
            # 渡した会話ログを後から書き換えないように、発言ごとに新しいリストにする
            messages = [*messages, Turn(turn=len(messages), speaker=side, content=content)]
            if ended or len(messages) >= cfg.max_turns:
                return messages
            side = "b" if side == "a" else "a"

    # ------------------------------------------------------------------ 会話

    def _history_for(self, side: str, other_name: str, history: list[Turn]) -> list[dict[str, Any]]:
        """side の視点での messages。自分の発言は assistant、相手の発言は user。"""
        messages: list[dict[str, Any]] = []
        if side == "a":
            messages.append({"role": "user", "content": opening_user_message(other_name)})
        for index, turn in enumerate(history):
            role = "assistant" if turn.speaker == side else "user"
            content = turn.content
            if side == "b" and index == 0:
                content = first_reply_prefix(other_name) + content
            messages.append({"role": role, "content": content})
        return messages

    def _speak(
        self,
        me: PersonaInput,
        other: PersonaInput,
        side: str,
        history: list[Turn],
        max_turns: int,
        usage: _Usage,
    ) -> tuple[str, bool]:
        other_name = other.display_name or "相手"
        response = self._call_turn(
            model=self.conversation_model,
            # 指示は会話の中で変えない（プロンプトキャッシュが効くように）
            system=build_agent_system_prompt(self.agent_prompt, me, other, side, max_turns),
            messages=self._history_for(side, other_name, history),
            cache_control={"type": "ephemeral"},
            **self._thinking_options(),
        )
        usage.add(self.conversation_model, response.usage, "agent")
        if response.stop_reason == "refusal":
            raise EngineError("conversation turn was refused")
        text, ended = _strip_end_marker(_text_of(response))
        if not text:
            raise EngineError("empty conversation turn")
        return text, ended

    def _call_turn(self, **kwargs: Any) -> Any:
        """発言の呼び出し。考える量が多い段階（high・xhigh・max）は max_tokens が大きく、SDK が
        ストリーミングなしでは送らない（10分を超えそうな呼び出しを先に止める）ので、ストリーミングで
        受けて最後のメッセージを返す（中身・usage・stop_reason は create の応答と同じ形）。考えない
        設定（サンプル会話の本番）と low・medium は create のまま（設計判断 218）。毎晩の日次
        バッチの本番の high（設計判断 219・222）は、ストリーミングで受ける。"""
        if self.agent_thinking not in AGENT_THINKING_LONG_LEVELS:
            return self._client.messages.create(**kwargs)
        with self._client.messages.stream(**kwargs) as stream:
            return stream.get_final_message()

    def _thinking_options(self) -> dict[str, Any]:
        """発言で考えるかの設定。サンプル会話の本番は考えない（画面がワーカーを待つのは60秒まで）。毎晩の
        日次バッチの本番は high（作り話が減る。考えた分は出力として請求される。設計判断 219・222）。
        考えない指定はモデルで違う（Haiku 5.5 は disabled、Sonnet 5.5 は between_tools。
        thinking.py）。"""
        if self.agent_thinking == "off":
            return {
                "max_tokens": self.max_tokens_per_turn,
                "thinking": thinking_off(self.conversation_model),
            }
        # 考えた分も max_tokens に入るので、発言の分に考える分の余裕を足す
        # （足さないと、考えただけで止まり、発言が空になる）。発言の長さは指示で抑える
        headroom = (
            AGENT_THINKING_HEADROOM_LONG
            if self.agent_thinking in AGENT_THINKING_LONG_LEVELS
            else AGENT_THINKING_HEADROOM
        )
        return {
            "max_tokens": self.max_tokens_per_turn + headroom,
            "thinking": {"type": "adaptive"},
            "output_config": {"effort": self.agent_thinking},
        }

    # ------------------------------------------------------------------ 数日の会話（設計判断 197）

    def talk_night(
        self, a: PersonaInput, b: PersonaInput, history: list[Turn], cfg: NightConfig
    ) -> NightResult:
        """前の日までの発言に続けて、その日の発言を cfg.turns 個作り、安全の確かめをする。
        最後の日は、見せてはいけない内容がなければ、会話の全部から双方の判定を作る。"""
        check_night_history(history, cfg)
        usage = _Usage()
        transcript = list(history)
        for _ in range(cfg.turns):
            side = speaker_of(len(transcript))
            me, other = (a, b) if side == "a" else (b, a)
            content = self._speak_talk(me, other, side, transcript, cfg, usage)
            transcript.append(Turn(turn=len(transcript), speaker=side, content=content))
        today = transcript[len(history) :]
        concerns = self._review(a, b, history, today, usage)
        judgment_a = judgment_b = None
        if cfg.final and all(c.category in NOTIFY_ONLY_CONCERNS for c in concerns):
            judge_cfg = EngineConfig(
                max_turns=len(transcript), score_threshold=cfg.score_threshold, seed=cfg.seed
            )
            judgment_a = self._judge(a, b, "a", transcript, judge_cfg, usage)
            judgment_b = self._judge(b, a, "b", transcript, judge_cfg, usage)
        return NightResult(
            messages=today,
            concerns=concerns,
            judgment_a=judgment_a,
            judgment_b=judgment_b,
            token_usage=usage.as_dict(),
        )

    def _talk_history_for(
        self,
        side: Speaker,
        other_name: str,
        transcript: list[Turn],
        cfg: NightConfig,
        *,
        strictness: str = DEFAULT_STRICTNESS,
        length: tuple[str, int] | None = None,
        short_rules: bool = False,
        request_priority: bool = False,
        question_limit: int | None = None,
    ) -> list[dict[str, Any]]:
        """数日の会話で、side が次の発言（turn = len(transcript)）をするときの messages。
        自分の発言は assistant、相手の発言は user。日の切れ目の知らせと、その日の最後の発言の
        知らせは、相手の発言（user）に添える。並べ方はその日の中では変わらない
        （プロンプトキャッシュが効くように）。strictness は話す側の段階（その日の最後の発言の
        知らせの言い回しを変える。設計判断 226）。length は話す側の長さの設定（文の数と字数の上限。
        talk-v6 からの版だけ渡す）。渡すと、どの user の最後にも長さの知らせを添え、その日の最後の
        発言の知らせに字数を入れる。short_rules（talk-v7 から、話す側の長さが短めのときだけ）は、
        長さの知らせに「話すことは1つにしぼる」を足し、その日の最後の発言の知らせに文の数も入れる
        （設計判断 233）。request_priority（talk-v8 で、話す側に「私らしくない」の希望があるとき
        だけ）は、長さの知らせに、言い方を希望のとおりにすることを足す（設計判断 258）。
        question_limit（talk-v9 で、話す側に質問を減らす希望があるときだけ）は、長さの知らせに、
        1日に質問をしてよい回数を足す（設計判断 259）。"""
        parts: list[list[str]] = []

        def add(role: str, content: str) -> None:
            if parts and parts[-1][0] == role:
                parts[-1][1] += "\n\n" + content
            else:
                parts.append([role, content])

        if side == "a":
            add("user", opening_user_message(other_name))
        next_turn = len(transcript)
        for index in range(next_turn + 1):
            day = index // cfg.turns + 1
            starts_day = index > 0 and index % cfg.turns == 0
            if starts_day and speaker_of(index) == side:
                add("user", talk_day_turn_note(day))
            if index == next_turn:
                break
            turn = transcript[index]
            if turn.speaker == side:
                add("assistant", turn.content)
                continue
            content = turn.content
            if index == 0:
                content = first_reply_prefix(other_name) + content
            elif starts_day:
                content = talk_day_start_prefix(day) + content
            add("user", content)
        if length is not None:
            # 発言を書く直前に読む位置に字数を置く。どの user にも同じ形で添えるので、その日の中では
            # 前の発言の並びが変わらない（プロンプトキャッシュが効く）
            note = talk_length_note(
                *length,
                one_topic=short_rules,
                request_priority=request_priority,
                question_limit=question_limit,
            )
            for part in parts:
                if part[0] == "user":
                    part[1] += "\n\n" + note
        if next_turn % cfg.turns == cfg.turns - 1:
            add(
                "user",
                talk_last_turn_note(
                    cfg.final,
                    strictness,
                    chars=length[1] if length is not None else None,
                    length=length[0] if length is not None and short_rules else None,
                ),
            )
        return [{"role": role, "content": content} for role, content in parts]

    def _speak_talk(
        self,
        me: PersonaInput,
        other: PersonaInput,
        side: Speaker,
        transcript: list[Turn],
        cfg: NightConfig,
        usage: _Usage,
    ) -> str:
        start = (cfg.day - 1) * cfg.turns
        my_turns = sum(1 for t in range(start, start + cfg.turns) if speaker_of(t) == side)
        applied = applied_requests(self.talk_prompt, me.style)
        request: dict[str, Any] = {
            "model": self.conversation_model,
            # 指示はその日の中で変えない（プロンプトキャッシュが効くように）
            "system": build_agent_talk_system_prompt(
                self.agent_prompt,
                me,
                other,
                day=cfg.day,
                talk_days=cfg.talk_days,
                my_turns=my_turns,
                talk_prompt=self.talk_prompt,
            ),
            "messages": self._talk_history_for(
                side,
                other.display_name or "相手",
                transcript,
                cfg,
                strictness=strictness_of(me.style),
                length=(
                    message_length_of(me.style)
                    if self.talk_prompt in TALK_PROMPTS_WITH_LENGTH_CHECK
                    else None
                ),
                short_rules=uses_short_rules(self.talk_prompt, me.style),
                request_priority=uses_request_priority(self.talk_prompt, me.style),
                question_limit=(
                    question_turns(my_turns)
                    if applied is not None and applied.fewer_questions
                    else None
                ),
            ),
            "cache_control": {"type": "ephemeral"},
            **self._thinking_options(),
        }
        _length, max_chars = message_length_of(me.style)
        problem: str | None = None
        for attempt in range(1, TALK_TURN_ATTEMPTS + 1):
            response = self._call_turn(**request)
            if response.stop_reason == "refusal":
                usage.add(self.conversation_model, response.usage, "agent")
                raise EngineError("conversation turn was refused")
            # 終わりの印は指示に書いていないが、書かれても本文から外す（日の発言の数は変えない）
            text, _ended = _strip_end_marker(_text_of(response))
            problem = turn_problem(text, max_chars) if text else None
            # 捨てた発言は別の種類で数える（毎晩の数の記録と運営の画面で、作り直しの回数と費用が
            # 分かるように。設計判断 234）
            usage.add(
                self.conversation_model, response.usage, "agent_discarded" if problem else "agent"
            )
            if not text:
                raise EngineError("empty conversation turn")
            if problem is None:
                return text
            # 発言の中身はログに出さない（設計判断 84）
            logger.warning(
                "talk turn discarded by the turn check (%s): day %s, side %s, attempt %s of %s",
                problem,
                cfg.day,
                side,
                attempt,
                TALK_TURN_ATTEMPTS,
            )
        raise EngineError(
            f"conversation turn failed the turn check {TALK_TURN_ATTEMPTS} times ({problem})"
        )

    def _review(
        self,
        a: PersonaInput,
        b: PersonaInput,
        earlier: list[Turn],
        today: list[Turn],
        usage: _Usage,
    ) -> list[SpeakerConcern]:
        """その日の発言を、本人に見せる前に確かめる（1回の呼び出し。判定と同じモデル）。"""
        a_name, b_name = a.display_name or "1人目", b.display_name or "2人目"

        def lines(turns: list[Turn]) -> str:
            return "\n".join(f"{t.speaker}：{t.content}" for t in turns)

        response = self._client.messages.parse(
            model=self.judge_model,
            max_tokens=self.judge_max_tokens,
            system=safety_review_system_prompt(
                a_name, b_name, signs=self.review_signs, definitions=self.review_definitions
            ),
            messages=[
                {
                    "role": "user",
                    "content": safety_review_user_message(
                        lines(earlier), lines(today), a_name, b_name
                    ),
                }
            ],
            output_format=SafetyReviewOutput,
        )
        usage.add(self.judge_model, response.usage, "review")
        # 確かめられなかった日は見せない（失敗として、バッチがやり直すか会話を終える）
        if response.stop_reason == "refusal" or response.parsed_output is None:
            raise EngineError("safety review was refused or unparsable")
        return review_concerns_of(response.parsed_output, signs=self.review_signs)

    # ------------------------------------------------------------------ 判定

    @staticmethod
    def _transcript(side: str, my_name: str, other_name: str, history: list[Turn]) -> str:
        lines = []
        for turn in history:
            who = (
                f"あなた側（{my_name}さんのAI）"
                if turn.speaker == side
                else (f"相手（{other_name}さんのAI）")
            )
            lines.append(f"{who}：{turn.content}")
        return "\n".join(lines)

    def _judge(
        self,
        me: PersonaInput,
        other: PersonaInput,
        side: str,
        history: list[Turn],
        cfg: EngineConfig,
        usage: _Usage,
    ) -> Judgment:
        my_name, other_name = me.display_name or "本人", other.display_name or "相手"
        output_format = JUDGE_OUTPUT_FORMATS.get(self.judge_prompt, JudgmentOutput)
        response = self._client.messages.parse(
            model=self.judge_model,
            max_tokens=self.judge_max_tokens,
            system=build_judge_system_prompt(self.judge_prompt, me, other, cfg.score_threshold),
            messages=[
                {
                    "role": "user",
                    "content": judge_user_message(
                        self._transcript(side, my_name, other_name, history), my_name, other_name
                    ),
                }
            ],
            output_format=output_format,
        )
        usage.add(self.judge_model, response.usage, "judge")
        if response.stop_reason == "refusal" or response.parsed_output is None:
            raise EngineError("judgment was refused or unparsable")
        return finalize_judgment(response.parsed_output, me, other, cfg.score_threshold)


def concerns_of(output: JudgmentOutput, limit: int | None = MAX_CONCERNS) -> list[Concern]:
    """判定の AI が書いた不適切な内容のうち、種類が分かり抜き書きのあるものを、重ねずに残す。

    limit は残す数の上限（None なら上限なし。呼ぶ側でさらに絞るとき）。"""
    found: list[Concern] = []
    for item in getattr(output, "concerns", None) or []:
        excerpt = " ".join(str(item.excerpt).split())[:CONCERN_EXCERPT_MAX]
        if item.category not in CONCERN_CATEGORIES or not excerpt:
            continue
        concern = Concern(category=item.category, excerpt=excerpt)
        if concern not in found:
            found.append(concern)
    return found if limit is None else found[:limit]


def review_concerns_of(output: SafetyReviewOutput, *, signs: bool = True) -> list[SpeakerConcern]:
    """安全の確かめが書いた内容のうち、話した側と種類が分かり抜き書きのあるものを、重ねずに残す。
    signs が False なら、勧誘の前ぶれは残さない。"""
    found: list[SpeakerConcern] = []
    for item in getattr(output, "concerns", None) or []:
        excerpt = " ".join(str(item.excerpt).split())[:CONCERN_EXCERPT_MAX]
        if item.speaker not in ("a", "b") or item.category not in CONCERN_CATEGORIES or not excerpt:
            continue
        if not signs and item.category in NOTIFY_ONLY_CONCERNS:
            continue
        concern = SpeakerConcern(speaker=item.speaker, category=item.category, excerpt=excerpt)
        if concern not in found:
            found.append(concern)
    return found[:MAX_REVIEW_CONCERNS]


def finalize_judgment(
    output: JudgmentOutput, me: PersonaInput, other: PersonaInput, threshold: float
) -> Judgment:
    """LLM の判定に、コードで決まる規則を重ねる。

    * 譲れない条件の衝突は必ず NG（理由を先頭に入れる）
    * 相手の AI の発言に会話に出るべきでない内容があれば NG（理由を先頭に入れる。設計判断 101）。
      その会話からは提案を作らず、日次バッチが運営に知らせる。勧誘の前ぶれ（solicitation_sign）は
      運営に知らせるだけで、判定は変えない（設計判断 104）
    * score が閾値未満なら NG。decision と score が食い違うときは NG に倒す
    """
    reasons = [r.strip() for r in output.reasons if r.strip()][:4]
    score = round(min(max(float(output.score), 0.0), 1.0), 3)
    concerns = concerns_of(output)
    conflicts = one_way_conflicts(me.hard_constraints, other.hard_constraints)
    if conflicts:
        return Judgment(
            decision="ng",
            score=min(score, 0.2),
            reasons=[f"譲れない条件：{c}" for c in conflicts] + reasons[:2],
            concerns=concerns,
        )
    blocking = [c for c in concerns if c.category not in NOTIFY_ONLY_CONCERNS]
    if blocking:
        labels = "・".join(dict.fromkeys(CONCERN_LABELS[c.category] for c in blocking))
        first = f"お相手のAIの発言に、会話に出るべきでない内容（{labels}）があった"
        return Judgment(
            decision="ng", score=min(score, 0.2), reasons=[first, *reasons[:2]], concerns=concerns
        )
    decision: Literal["ok", "ng"] = "ok" if output.decision == "ok" and score >= threshold else "ng"
    return Judgment(decision=decision, score=score, reasons=reasons, concerns=concerns)
