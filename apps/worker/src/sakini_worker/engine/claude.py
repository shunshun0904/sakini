"""会話エンジン 簡易版（v0.1）：Claude と LangGraph（設計書「会話エンジン（簡易版）」）。

* LangGraph の StateGraph で、ノード agent_a と agent_b を交互に呼ぶ。上限ターン数
  （cfg.max_turns）に達するか、一方が終了を宣言したら判定へ進む
* 判定ノード judge_a と judge_b は、それぞれ自分の本人のペルソナと会話ログを受け取り、
  構造化出力（decision, score, reasons）を返す。判定の指示（judge_prompt。既定 v3）と会話の指示
  （agent_prompt。既定 v2）は版を選べる。v0 以外の版は、記録するエンジンの版に
  0.1.0+judge-v1.agent-v1 のように付ける
* 判定の指示 v3 は、相手の AI の発言の、会話に出るべきでない内容（concerns）も返す。
  見つかった会話は NG にし、日次バッチが運営に知らせる（設計判断 101）
* 同調しすぎを抑えるため、判定の指示に減点基準を明記し、譲れない条件の衝突は
  コードでも必ず NG にする
* Claude は公式 SDK（anthropic）で呼ぶ。会話は思考なし・プロンプトキャッシュあり
"""

from __future__ import annotations

import re
from dataclasses import dataclass, field
from typing import Any, Literal, TypedDict

import anthropic
from langgraph.graph import END, START, StateGraph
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
    PersonaInput,
    SessionResult,
    Turn,
)
from sakini_worker.engine.prompts import (
    AGENT_PROMPT_VERSIONS,
    END_MARKER,
    JUDGE_PROMPT_VERSIONS,
    build_agent_system_prompt,
    build_judge_system_prompt,
    first_reply_prefix,
    judge_user_message,
    opening_user_message,
)

DEFAULT_MODEL = "claude-haiku-5-5"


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
}


# 判定1件で残す不適切な内容の数と、抜き書きの長さの上限（指示は40字以内。少しはみ出しても残す）
MAX_CONCERNS = 5
CONCERN_EXCERPT_MAX = 80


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


class _State(TypedDict):
    messages: list[Turn]
    finished: bool
    judgment_a: Judgment | None
    judgment_b: Judgment | None


_END_PATTERN = re.compile(r"\s*\[?会話終了\]?\s*$")


def _strip_end_marker(text: str) -> tuple[str, bool]:
    if END_MARKER in text or _END_PATTERN.search(text):
        cleaned = text.replace(END_MARKER, "")
        cleaned = _END_PATTERN.sub("", cleaned).strip()
        return cleaned, True
    return text.strip(), False


# 会話の発言で考えるときの考える量（off は考えない。今の本番）
AGENT_THINKING_LEVELS = ("off", "low", "medium")
# 発言で考えるときに、max_tokens に足す考える分の余裕（考えた分だけが請求される）
AGENT_THINKING_HEADROOM = 4000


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
        judge_max_tokens: int = 4000,
        judge_prompt: str = "v4",
        agent_prompt: str = "v2",
        agent_thinking: str = "off",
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
        self._client = client if client is not None else anthropic.Anthropic()
        self.conversation_model = conversation_model
        self.judge_model = judge_model
        self.max_tokens_per_turn = max_tokens_per_turn
        self.judge_max_tokens = judge_max_tokens
        self.judge_prompt = judge_prompt
        self.agent_prompt = agent_prompt
        self.agent_thinking = agent_thinking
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

    # ------------------------------------------------------------------ 実行

    def run(self, a: PersonaInput, b: PersonaInput, cfg: EngineConfig) -> SessionResult:
        usage = _Usage()
        graph = self._build_graph(a, b, cfg, usage)
        initial: _State = {
            "messages": [],
            "finished": False,
            "judgment_a": None,
            "judgment_b": None,
        }
        final = graph.invoke(initial, {"recursion_limit": cfg.max_turns + 10})
        judgment_a, judgment_b = final["judgment_a"], final["judgment_b"]
        if judgment_a is None or judgment_b is None:
            raise EngineError("judgment missing")
        return SessionResult(
            messages=list(final["messages"]),
            judgment_a=judgment_a,
            judgment_b=judgment_b,
            token_usage=usage.as_dict(),
        )

    def _build_graph(self, a: PersonaInput, b: PersonaInput, cfg: EngineConfig, usage: _Usage):
        def agent(side: Literal["a", "b"]):
            def node(state: _State) -> dict[str, Any]:
                me, other = (a, b) if side == "a" else (b, a)
                content, ended = self._speak(
                    me, other, side, state["messages"], cfg.max_turns, usage
                )
                turn = Turn(turn=len(state["messages"]), speaker=side, content=content)
                messages = [*state["messages"], turn]
                return {"messages": messages, "finished": ended or len(messages) >= cfg.max_turns}

            return node

        def judge(side: Literal["a", "b"]):
            def node(state: _State) -> dict[str, Any]:
                me, other = (a, b) if side == "a" else (b, a)
                judgment = self._judge(me, other, side, state["messages"], cfg, usage)
                return {f"judgment_{side}": judgment}

            return node

        def after(next_agent: str):
            def route(state: _State) -> str:
                return "judge_a" if state["finished"] else next_agent

            return route

        graph = StateGraph(_State)
        graph.add_node("agent_a", agent("a"))
        graph.add_node("agent_b", agent("b"))
        graph.add_node("judge_a", judge("a"))
        graph.add_node("judge_b", judge("b"))
        graph.add_edge(START, "agent_a")
        graph.add_conditional_edges("agent_a", after("agent_b"), ["agent_b", "judge_a"])
        graph.add_conditional_edges("agent_b", after("agent_a"), ["agent_a", "judge_a"])
        graph.add_edge("judge_a", "judge_b")
        graph.add_edge("judge_b", END)
        return graph.compile()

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
        response = self._client.messages.create(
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

    def _thinking_options(self) -> dict[str, Any]:
        """発言で考えるかの設定。今の本番は考えない（短い雑談の返事なので。考えた分は出力として請求される）。"""
        if self.agent_thinking == "off":
            return {"max_tokens": self.max_tokens_per_turn, "thinking": {"type": "disabled"}}
        # Haiku 5.5 では考えた分も max_tokens に入るので、発言の分に考える分の余裕を足す
        # （足さないと、考えただけで止まり、発言が空になる）。発言の長さは指示で抑える
        return {
            "max_tokens": self.max_tokens_per_turn + AGENT_THINKING_HEADROOM,
            "thinking": {"type": "adaptive"},
            "output_config": {"effort": self.agent_thinking},
        }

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
