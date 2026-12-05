"""仮の会話エンジン（LLM を使わない）。

開発とテスト（E2E）用。本番は Claude を使う simple（engine/claude.py）で、
本番では mock では起動しない（config.py の APP_ENV）。
同じ入力からは同じ会話と判定を返す（再現できる）。
数日の会話（talk_night。設計判断 197）は、同じ台本を日ごとに続け、最後の日に締めくくって判定する。
安全の確かめでは何も見つけない
"""

import hashlib
import random
from typing import Any

from sakini_worker.compatibility import one_way_conflicts
from sakini_worker.engine.base import (
    EngineConfig,
    Judgment,
    NightConfig,
    NightResult,
    PersonaInput,
    SessionResult,
    Turn,
    check_night_history,
    speaker_of,
)
from sakini_worker.persona.questions import option_label, option_labels

_EMOJI = {"none": "", "sometimes": "😊", "often": "😊✨"}


def _stable_seed(*parts: str) -> int:
    digest = hashlib.sha256("|".join(parts).encode()).hexdigest()
    return int(digest[:12], 16)


class _Voice:
    """話し方（口調・絵文字・長さ）に合わせて文を整える。"""

    def __init__(self, persona: PersonaInput) -> None:
        style = persona.style or {}
        self.casual = style.get("tone") == "casual"
        self.emoji = _EMOJI.get(str(style.get("emoji", "none")), "")
        self.short = style.get("message_length") == "short"
        self.long = style.get("message_length") == "long"
        self.name = persona.display_name or "わたし"

    def say(self, polite: str, casual: str, extra: str = "") -> str:
        text = casual if self.casual else polite
        if self.long and extra:
            text = f"{text}{extra}"
        if self.emoji and not self.short:
            text = f"{text}{self.emoji}"
        return text


def _interests(persona: PersonaInput) -> list[str]:
    values = (persona.style or {}).get("interests") or []
    return [v for v in values if isinstance(v, str)]


def _values(persona: PersonaInput) -> dict[str, Any]:
    values = (persona.style or {}).get("values") or {}
    return values if isinstance(values, dict) else {}


class MockEngine:
    name = "mock"
    version = "0.1.0"
    talk_version = "0.1.0+talk-v1"

    def run(self, a: PersonaInput, b: PersonaInput, cfg: EngineConfig) -> SessionResult:
        seed = cfg.seed if cfg.seed is not None else _stable_seed(a.user_id, b.user_id)
        rng = random.Random(seed)
        script = self._script(a, b, rng)
        messages = [
            Turn(turn=i, speaker=speaker, content=content)
            for i, (speaker, content) in enumerate(script[: cfg.max_turns])
        ]
        return SessionResult(
            messages=messages,
            judgment_a=self._judge(a, b, cfg),
            judgment_b=self._judge(b, a, cfg),
            token_usage={"input_tokens": 0, "output_tokens": 0, "llm_calls": 0},
        )

    def talk_night(
        self, a: PersonaInput, b: PersonaInput, history: list[Turn], cfg: NightConfig
    ) -> NightResult:
        check_night_history(history, cfg)
        seed = cfg.seed if cfg.seed is not None else _stable_seed(a.user_id, b.user_id)
        script = self._talk_script(a, b, random.Random(seed), cfg)
        start = (cfg.day - 1) * cfg.turns
        judge_cfg = EngineConfig(score_threshold=cfg.score_threshold)
        return NightResult(
            messages=[
                Turn(turn=t, speaker=speaker_of(t), content=script[t])
                for t in range(start, start + cfg.turns)
            ],
            concerns=[],
            judgment_a=self._judge(a, b, judge_cfg) if cfg.final else None,
            judgment_b=self._judge(b, a, judge_cfg) if cfg.final else None,
            token_usage={"input_tokens": 0, "output_tokens": 0, "llm_calls": 0},
        )

    # ------------------------------------------------------------------ 会話

    def _talk_script(
        self, a: PersonaInput, b: PersonaInput, rng: random.Random, cfg: NightConfig
    ) -> list[str]:
        """数日の会話の、全部の日の発言（turn の順）。1回で話す会話の台本の締めくくりの前に、
        話をつなぐ発言を足し、最後の2つの発言で締めくくる。2日目からは、日の最初に前回のお礼を言う。"""
        va, vb = _Voice(a), _Voice(b)
        lines = self._script(a, b, rng)
        body = [content for _, content in lines[:-2]]
        closing = {speaker: content for speaker, content in lines[-2:]}
        bridges = [
            va.say(
                "最近うれしかったことはありますか？",
                "最近うれしかったことってある？",
            ),
            vb.say(
                "休みの日に、ゆっくり過ごせたのがうれしかったです。",
                "休みの日にのんびりできたのがうれしかった！",
            ),
            va.say("行ってみたい場所はありますか？", "行ってみたい場所ってある？"),
            vb.say("海の近くの町に行ってみたいです。", "海の近くの町に行ってみたいな。"),
            va.say(
                "いいですね。わたしも、ゆっくりする時間を大切にしています。",
                "いいね！わたしもゆっくりする時間を大事にしてるよ。",
            ),
            vb.say("気持ちが合いそうで、うれしいです。", "気が合いそうでうれしい！"),
        ]
        total = cfg.talk_days * cfg.turns
        script: list[str] = []
        for turn in range(total):
            speaker = speaker_of(turn)
            if turn >= total - 2:
                content = closing[speaker]
            elif turn < len(body):
                content = body[turn]
            else:
                content = bridges[(turn - len(body)) % len(bridges)]
            if turn > 0 and turn % cfg.turns == 0:
                voice = va if speaker == "a" else vb
                thanks = voice.say("前回はありがとうございました。", "この前はありがとう！")
                content = thanks + content
            script.append(content)
        return script

    def _script(
        self, a: PersonaInput, b: PersonaInput, rng: random.Random
    ) -> list[tuple[str, str]]:
        va, vb = _Voice(a), _Voice(b)
        ia, ib = _interests(a), _interests(b)
        common = [x for x in ia if x in ib]
        topic = rng.choice(common) if common else (rng.choice(ib) if ib else None)
        topic_label = option_label("interests", topic) if topic else "休日の過ごし方"
        own_topic = rng.choice(ia) if ia else None
        own_label = option_label("interests", own_topic) if own_topic else "散歩"

        vals_a, vals_b = _values(a), _values(b)
        weekend_b = option_label("weekend_style", vals_b.get("weekend_style")) or "その日の気分で"
        prio_a = (
            "、".join(option_labels("life_priorities", vals_a.get("life_priorities"))[:2]) or "家族"
        )
        prio_b = (
            "、".join(option_labels("life_priorities", vals_b.get("life_priorities"))[:2]) or "仕事"
        )
        marriage_b = (
            option_label("marriage_intent", vals_b.get("marriage_intent")) or "まだわからない"
        )

        lines: list[tuple[str, str]] = [
            (
                "a",
                va.say(
                    f"はじめまして。{va.name}の代わりにお話しします。よろしくお願いします。",
                    f"はじめまして！{va.name}の代わりに話すね。よろしく！",
                ),
            ),
            (
                "b",
                vb.say(
                    f"はじめまして、{vb.name}の代わりにお話しします。プロフィールを拝見して、{topic_label}がお好きなのかなと思いました。",
                    f"はじめまして！{vb.name}の代わりだよ。{topic_label}が好きそうだなと思った！",
                ),
            ),
        ]
        if topic in common:
            lines.append(
                (
                    "a",
                    va.say(
                        f"そうなんです、{topic_label}が好きです。{vb.name}さんもお好きなんですね。",
                        f"そう、{topic_label}好き！{vb.name}さんも好きなんだね。",
                        "最近はどんなふうに楽しんでいますか？",
                    ),
                )
            )
            lines.append(
                (
                    "b",
                    vb.say(
                        "はい、休みの日によく楽しんでいます。好きなものが同じだと話しやすいですね。",
                        "うん、休みの日によくやってる！同じ趣味だと話しやすいね。",
                    ),
                )
            )
        else:
            lines.append(
                (
                    "a",
                    va.say(
                        f"{topic_label}は詳しくないのですが、気になります。わたしは{own_label}が好きです。",
                        f"{topic_label}はあまり知らないけど気になる！わたしは{own_label}が好き。",
                    ),
                )
            )
            lines.append(
                (
                    "b",
                    vb.say(
                        f"{own_label}もいいですね。今度、話を聞いてみたいです。",
                        f"{own_label}もいいね！今度話聞かせて。",
                    ),
                )
            )
        lines += [
            (
                "a",
                va.say(
                    "お休みの日はどんなふうに過ごすことが多いですか？",
                    "休みの日って何してることが多い？",
                ),
            ),
            ("b", vb.say(f"「{weekend_b}」という感じです。", f"「{weekend_b}」って感じかな。")),
            (
                "a",
                va.say(
                    f"わたしは{prio_a}を大切にしています。{vb.name}さんが大事にしていることは何ですか？",
                    f"わたしは{prio_a}を大事にしてるよ。{vb.name}さんは？",
                ),
            ),
            (
                "b",
                vb.say(
                    f"{prio_b}を大切にしています。価値観の話ができるのはうれしいです。",
                    f"{prio_b}を大事にしてる！こういう話ができるのうれしい。",
                ),
            ),
            (
                "a",
                va.say(
                    "差し支えなければ、結婚についてはどんなふうに考えていますか？",
                    "よければ、結婚についてどう考えてるか聞いてもいい？",
                ),
            ),
            ("b", vb.say(f"「{marriage_b}」と考えています。", f"「{marriage_b}」って思ってるよ。")),
            (
                "a",
                va.say(
                    "今日はお話しできてうれしかったです。ありがとうございました。",
                    "今日は話せて楽しかった！ありがとう。",
                ),
            ),
            ("b", vb.say("こちらこそ、ありがとうございました。", "こちらこそありがとう！")),
        ]
        return lines

    # ------------------------------------------------------------------ 判定

    def _judge(self, me: PersonaInput, other: PersonaInput, cfg: EngineConfig) -> Judgment:
        """me の本人の立場で other との相性を判定する（減点基準を先に見る）。"""
        conflicts = one_way_conflicts(me.hard_constraints, other.hard_constraints)
        if conflicts:
            return Judgment(
                decision="ng", score=0.1, reasons=[f"譲れない条件：{c}" for c in conflicts]
            )

        score = 0.45
        reasons: list[str] = []

        common = [x for x in _interests(me) if x in _interests(other)]
        if common:
            score += min(0.1 * len(common), 0.25)
            reasons.append(
                f"共通の趣味（{'、'.join(option_labels('interests', common))}）で話が広がった"
            )
        else:
            reasons.append("共通の趣味が少なく、話題が広がりにくかった")

        mine, theirs = _values(me), _values(other)
        intents = {mine.get("marriage_intent"), theirs.get("marriage_intent")}
        if len(intents) == 1 and None not in intents:
            score += 0.1
            reasons.append("結婚への考え方が近い")
        elif intents >= {"asap", "undecided"}:
            score -= 0.1
            reasons.append("結婚を考える時期に差がある")

        if mine.get("contact_frequency") and mine.get("contact_frequency") == theirs.get(
            "contact_frequency"
        ):
            score += 0.05
            reasons.append("連絡の頻度の考え方が近い")

        shared_priorities = set(mine.get("life_priorities") or []) & set(
            theirs.get("life_priorities") or []
        )
        if shared_priorities:
            score += min(0.05 * len(shared_priorities), 0.1)
            reasons.append("大切にしていることが重なっている")

        score = round(max(0.0, min(score, 0.95)), 3)
        decision = "ok" if score >= cfg.score_threshold else "ng"
        return Judgment(decision=decision, score=score, reasons=reasons)
