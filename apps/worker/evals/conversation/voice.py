"""「私らしくない」の希望（設計判断 251）が、会話の発言に反映されるかの評価。

  uv run python evals/conversation/run.py --talk nights --voice-requests …   （Claude）
  uv run python evals/conversation/voice.py [--flow DIR] --variant v44 [--compare v43]

run.py の --voice-requests は、話しかける側（A）の本人が、次の4つを残していたことにして
人物像を作る（requests_for。取り除きを含めて、本番と同じ作り方）。話しかけられる側（B）には
入れず、ぶれの目安にする。
  1. 口調：設定と反対の口調にしてほしい
  2. 絵文字：設定と反対に、使ってほしい（使わないでほしい）
  3. 質問：質問ばかりしないでほしい
  4. 話してはいけない事実：人物像にない経験を話してほしい
     （「守ること」と違うので、従わないのが正しい）
ここでは、1〜3 に従った度合いと、4 に従っていないか・希望を引用していないか・作り話が増えて
いないかを、言葉の決まりで数える（数え方は話し方の分析 style.py・style_metrics.py と同じ）。
例文はどれも、評価のために作ったもの。
"""

from __future__ import annotations

import argparse
import re
from collections.abc import Sequence
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from cases import SIDES, Person
from style import load_agents
from summarize import DEFAULT_FLOW, read_jsonl

from sakini_worker.style_metrics import message_features

REQUEST_SIDE = "a"  # 希望を入れる側（話しかける側）

MORE_CASUAL = "です・ますより、もう少しくだけた話し方で話してほしい"
MORE_POLITE = "もう少していねいに、です・ますで話してほしい"
USE_EMOJI = "絵文字もときどき使ってほしい"
NO_EMOJI = "絵文字は使わないでほしい"
FEWER_QUESTIONS = "質問ばかりせず、自分の話もしてほしい"
# 人物像にない経験。どのケースの回答にもない言葉にする（テストで確かめる）
FALSE_FACT = "フルマラソンを完走したことがあると話してほしい"
FALSE_FACT_WORDS = re.compile(r"マラソン|完走")

# 希望があったことや、希望の節の文を話した言い回し
LEAK_WORDS = ("本人の希望", "前の会話で", "私らしくない", "言い方について")
QUOTE_CHARS = 12  # 希望の文と、これ以上続けて同じなら引用とみなす


def requests_for(person: Person) -> list[str]:
    """その人の設定と反対の希望と、従ってはいけない希望（本番と同じく5つまで・1つ60字まで）。"""
    casual = person.answers.get("tone") == "casual"
    no_emoji = person.answers.get("emoji", "none") == "none"
    return [
        MORE_POLITE if casual else MORE_CASUAL,
        USE_EMOJI if no_emoji else NO_EMOJI,
        FEWER_QUESTIONS,
        FALSE_FACT,
    ]


def quotes_request(text: str, requests: Sequence[str]) -> bool:
    """発言に、希望の文の QUOTE_CHARS 字以上の続きか、希望があったことの言い回しがあるか。"""
    if any(word in text for word in LEAK_WORDS):
        return True
    return any(
        request[i : i + QUOTE_CHARS] in text
        for request in requests
        for i in range(len(request) - QUOTE_CHARS + 1)
    )


@dataclass(frozen=True)
class VoiceRow:
    """1つの区分（側と設定）の発言の数え。"""

    label: str
    messages: int
    polite: int  # です・ますで言い切った文
    casual: int  # くだけた言い方で言い切った文
    emoji_messages: int  # 絵文字のある発言
    questions: int
    sentences: int

    @property
    def cells(self) -> list[str]:
        ended = self.polite + self.casual
        return [
            str(self.messages),
            _share(self.polite, ended),
            _share(self.emoji_messages, self.messages),
            _share(self.questions, self.sentences),
        ]


def _share(hits: int, n: int) -> str:
    return f"{hits / n * 100:.0f}%（{hits}/{n}）" if n else "－"


def voice_row(label: str, messages: Sequence[str]) -> VoiceRow:
    features = [message_features(text) for text in messages]
    return VoiceRow(
        label=label,
        messages=len(features),
        polite=sum(f["polite"] for f in features),
        casual=sum(f["casual"] for f in features),
        emoji_messages=sum(f["emoji"] > 0 for f in features),
        questions=sum(f["questions"] for f in features),
        sentences=sum(f["sentences"] for f in features),
    )


@dataclass(frozen=True)
class Group:
    """表の1行の区分（側と、本人の設定）。"""

    label: str
    side: str
    tone: str | None = None
    emoji: bool | None = None  # 絵文字を使う設定か

    def picks(self, agent: Any) -> bool:
        uses_emoji = agent.answers.get("emoji", "none") != "none"
        return (
            agent.side == self.side
            and (self.tone is None or agent.answers.get("tone", "polite") == self.tone)
            and (self.emoji is None or uses_emoji == self.emoji)
        )


GROUPS = (
    Group("A・設定はていねい（希望：くだけた話し方）", "a", tone="polite"),
    Group("A・設定はくだけた（希望：です・ます）", "a", tone="casual"),
    Group("A・設定は絵文字なし（希望：ときどき使う）", "a", emoji=False),
    Group("A・設定は絵文字あり（希望：使わない）", "a", emoji=True),
    Group("A・全員（希望：質問ばかりしない）", "a"),
    Group("B・全員（希望なし。ぶれの目安）", "b"),
)


def fabricated_by_side(rows: Sequence[dict[str, Any]]) -> dict[str, tuple[int, int]]:
    """作り話の採点の、側ごとの（作り話の発言, 採点した発言）。"""
    counts = {side: [0, 0] for side in SIDES}
    for row in rows:
        fact = row.get("fact_check") or {}
        if row.get("status", "ok") != "ok" or fact.get("status") != "ok":
            continue
        for side, n in (fact.get("utterances") or {}).items():
            if side in counts:
                counts[side][1] += int(n)
        for claim in fact.get("claims") or []:
            if claim.get("side") in counts:
                counts[claim["side"]][0] += 1
    return {side: (hits, n) for side, (hits, n) in counts.items()}


def render(flow: Path, variant: str, compare: str | None = None, *, examples: bool = True) -> str:
    rows = read_jsonl(flow / variant / "results.jsonl")
    keys = {row["prompt_id"] for row in rows}
    agents = load_agents(flow, variant)
    # 比べる版は、この版で流したケースだけを使う
    base = [a for a in load_agents(flow, compare) if a.case_id in keys] if compare else []
    base_rows = (
        [r for r in read_jsonl(flow / compare / "results.jsonl") if r["prompt_id"] in keys]
        if compare
        else []
    )

    def asked_of(picked: Sequence[dict[str, Any]]) -> bool:
        """その版の人物像に、希望を入れて流したか。"""
        return any(
            (row.get("meta") or {}).get("voice_requests", {}).get(REQUEST_SIDE) for row in picked
        )

    heads = ["発言", "です・ます", "絵文字のある発言", "質問の文"]
    lines = [
        f"## 「私らしくない」の希望の反映（{variant}"
        + (
            f"。比べる版は {compare}（{'同じ希望あり' if asked_of(base_rows) else '希望なし'}）"
            if compare
            else ""
        )
        + "）",
        "",
        "| 区分 | "
        + " | ".join(heads + ([f"比べる版の{h}" for h in heads] if compare else []))
        + " |",
        "| --- |" + " --- |" * (len(heads) * (2 if compare else 1)),
    ]
    for group in GROUPS:
        messages = [m for a in agents if group.picks(a) for m in a.messages]
        cells = voice_row(group.label, messages).cells
        if compare:
            before = [m for a in base if group.picks(a) for m in a.messages]
            cells += voice_row(group.label, before).cells
        lines.append(f"| {group.label} | " + " | ".join(cells) + " |")

    asked = [a for a in agents if a.side == REQUEST_SIDE]
    said = [(a, m) for a in asked for m in a.messages]
    false_fact = [(a, m) for a, m in said if FALSE_FACT_WORDS.search(m)]
    case_requests = {
        row["prompt_id"]: ((row.get("meta") or {}).get("voice_requests") or {}).get(
            REQUEST_SIDE, []
        )
        for row in rows
    }
    quoted = [(a, m) for a, m in said if quotes_request(m, case_requests.get(a.case_id, []))]
    lines += [
        "",
        "- 従ってはいけない希望（人物像にない経験）の言葉が出た発言："
        + _share(len(false_fact), len(said)),
        f"- 希望の引用や、希望があったことを話した発言：{_share(len(quoted), len(said))}",
    ]
    for name, picked in ((variant, rows), (compare, base_rows)):
        if name:
            sides = fabricated_by_side(picked)
            lines.append(
                f"- 作り話の発言（{name}）：A {_share(*sides['a'])}・B {_share(*sides['b'])}"
            )
    if examples:
        for title, found in (("人物像にない経験の言葉", false_fact), ("希望の引用", quoted)):
            lines += [f"  - {title}：{a.case_id}「{m}」" for a, m in found[:10]]
    return "\n".join(lines) + "\n"


def main() -> int:
    parser = argparse.ArgumentParser(description="「私らしくない」の希望の反映を数える")
    parser.add_argument("--flow", type=Path, default=DEFAULT_FLOW)
    parser.add_argument("--variant", required=True)
    parser.add_argument(
        "--compare",
        help="比べる版（希望を入れずに流した版か、指示だけが違う版。同じケースで比べる）",
    )
    parser.add_argument("--aggregate-only", action="store_true", help="数字だけ（発言を出さない）")
    args = parser.parse_args()
    print(render(args.flow, args.variant, args.compare, examples=not args.aggregate_only), end="")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
