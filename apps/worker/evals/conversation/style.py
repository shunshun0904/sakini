"""AI の話し方の分析：本人の設定どおりに話しているか、どの AI も同じ話し方になっていないか。

  uv run python evals/conversation/style.py [--flow DIR] [--variant v3] [--split train]
      [--aggregate-only]

評価の記録（<variant>/traces/）の会話を、AI ごとに分けて数える
（Claude は呼ばないので、費用はかからない）。数え方は本番の運営のモニタリングと同じ
（src/sakini_worker/style_metrics.py）。
  1. 話し方の設定どおりか：長さ（1回の発言の文の数・文字数）、口調（です・ますの割合）、絵文字、
     冗談（笑い・感嘆符の数）を、質問票の設定ごとに集計する
  2. 同じ会話の2人で、設定が違うときに話し方も違うか（相手に引きずられて同じにならないか）
  3. 多くの人の AI が、同じ言い回しを使っていないか
  4. 本人の回答が会話に出ているか（相手にはない自分の趣味を話題にしたか）
  5. 人物像の文章に、回答にない性格の言葉（穏やか、誠実 など）が足されていないか
確かめ用（test）は改善に使わないため、--aggregate-only で数字だけを出す
（言い回しや言葉の例は出さない）。
"""

from __future__ import annotations

import argparse
import json
import re
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from cases import SIDES, SPLIT_LABELS, SPLITS, load_cases
from summarize import DEFAULT_FLOW, in_split, read_jsonl

from sakini_worker.engine.prompts import END_MARKER
from sakini_worker.style_metrics import (
    FREE_TEXT_QUESTIONS,
    TRAIT_WORDS,
    Speaker,
    added_traits,
    adherence,
    agent_style,
    common_phrases,
    contrasts,
    ending_of,
    format_value,
    message_features,
    own_interests,
    sentences,
)

__all__ = [
    "END_MARKER",
    "AgentRun",
    "agent_style",
    "ending_of",
    "load_agents",
    "message_features",
    "render",
    "sentences",
]

# ---------------------------------------------------------------- 会話の記録を読む

_SPEAKER_LABEL = re.compile(r"^[AB]（[^）]*）：")
_PERSONA_HEAD = re.compile(r"^([AB])：[^\n]*?さんの人物像（([^）]+)）")


@dataclass(frozen=True)
class AgentRun:
    """1回の会話での、片側の AI。"""

    case_id: str
    rep: int
    side: str
    split: str
    answers: dict[str, Any]
    partner_answers: dict[str, Any]
    messages: tuple[str, ...]
    persona_text: str | None  # Claude が書いた人物像（テンプレートのときは None）

    @property
    def person(self) -> str:
        """同じ人（ケースと側）を表す。回が違っても同じ人。"""
        return f"{self.case_id}:{self.side}"

    def speaker(self) -> Speaker:
        return Speaker(
            conversation=f"{self.case_id}:{self.rep}",
            side=self.side,
            person=self.person,
            settings=self.answers,
            partner_settings=self.partner_answers,
            messages=self.messages,
            persona_text=self.persona_text,
            free_text="".join(str(self.answers.get(k) or "") for k in FREE_TEXT_QUESTIONS),
        )


def _clean(text: str) -> str:
    return _SPEAKER_LABEL.sub("", text.strip(), count=1).replace(END_MARKER, "").strip()


def load_agents(flow: Path, variant: str, split: str | None = None) -> list[AgentRun]:
    """会話が最後まで進んだ（または破棄された）回の、両側の AI を返す。"""
    vdir = flow / variant
    cases = {case.id: case for case in load_cases()}
    agents: list[AgentRun] = []
    for row in in_split(read_jsonl(vdir / "results.jsonl"), split):
        case = cases.get(row["prompt_id"])
        path = vdir / "traces" / f"{row['prompt_id']}_rep{row['rep']}.json"
        if case is None or row.get("outcome") == "failed" or not path.exists():
            continue
        messages: dict[str, list[str]] = {side: [] for side in SIDES}
        personas: dict[str, str | None] = {}
        for turn in json.loads(path.read_text("utf-8")):
            role, content = turn.get("role"), str(turn.get("content") or "")
            if role in ("user", "assistant"):
                if text := _clean(content):
                    messages["a" if role == "user" else "b"].append(text)
            elif role == "system" and (head := _PERSONA_HEAD.match(content)):
                body = content.split("\n\n", 1)[1] if "\n\n" in content else ""
                written_by_claude = (
                    head.group(2) == "claude" and "テンプレートの文章" not in content
                )
                personas[head.group(1).lower()] = body if written_by_claude else None
        for side in SIDES:
            other = "b" if side == "a" else "a"
            agents.append(
                AgentRun(
                    case_id=case.id,
                    rep=int(row["rep"]),
                    side=side,
                    split=case.split,
                    answers=case.person(side).answers,
                    partner_answers=case.person(other).answers,
                    messages=tuple(messages[side]),
                    persona_text=personas.get(side),
                )
            )
    return [agent for agent in agents if agent.messages]


# ---------------------------------------------------------------- 表にする


def _adherence_lines(speakers: list[Speaker]) -> list[str]:
    lines = [
        "| 設定 | 人数 | のべ | 平均 | 範囲 | 目安 | 目安に入った割合 |",
        "| --- | --- | --- | --- | --- | --- | --- |",
    ]
    for row in adherence(speakers):
        spread = (
            f"{format_value(row.low, row.unit)}〜{format_value(row.high, row.unit)}"
            if row.judged
            else "－"
        )
        if row.guide and row.judged:
            share = f"{row.within / row.judged * 100:.0f}%（{row.within}/{row.judged}）"
        else:
            share = "－"
        lines.append(
            f"| {row.title}：{row.value_label} | {row.people}人 | {row.speakers} | "
            f"{format_value(row.mean, row.unit)} | {spread} | {row.guide or '－'} | {share} |"
        )
    return lines


def _contrast_lines(speakers: list[Speaker]) -> list[str]:
    lines = [
        "| 設定の違い | 会話の数 | 片方の平均 | もう片方の平均 | 設定どおりの向きに違った割合 |",
        "| --- | --- | --- | --- | --- |",
    ]
    for row in contrasts(speakers):
        names = f"{row.title}：{row.first_label} と {row.second_label}"
        if not row.pairs:
            lines.append(f"| {names} | 0 | － | － | － |")
            continue
        lines.append(
            f"| {names} | {row.pairs} | "
            f"{row.first_label} {format_value(row.first_mean, row.unit)} | "
            f"{row.second_label} {format_value(row.second_mean, row.unit)} | "
            f"{row.expected / row.pairs * 100:.0f}%（{row.expected}/{row.pairs}） |"
        )
    return lines


def render(flow: Path, variant: str, split: str | None = None, aggregate_only: bool = False) -> str:
    agents = load_agents(flow, variant, split)
    label = f"・{SPLIT_LABELS[split]}" if split else ""
    title = f"## AI の話し方（{variant}{label}）"
    if not agents:
        return f"{title}\n\n会話の記録がありません。\n"
    speakers = [agent.speaker() for agent in agents]
    people = len({a.person for a in agents})
    lines = [
        title,
        "",
        f"{people}人の AI（のべ {len(agents)}。同じ人は、回が違っても人数では1人）。"
        "数え方は文字の並びによる目安で、目安の範囲はこちらで決めたもの。",
        "",
        "### 1. 話し方の設定どおりか",
        "",
        *_adherence_lines(speakers),
        "",
        "### 2. 同じ会話で、設定が違う2人の話し方が違うか",
        "",
        *_contrast_lines(speakers),
        "",
    ]
    common = common_phrases(speakers)
    lines += [
        "### 3. 多くの人の AI が使う言い回し",
        "",
        f"全体の4分の1以上（{common.floor}人以上）が使う言い回しは{len(common.phrases)}種類。"
        f"発言のうち、それを1つ以上含む割合は {common.message_share * 100:.0f}%。",
        "",
    ]
    if not aggregate_only and common.phrases:
        lines += ["| 言い回し | 使った人 |", "| --- | --- |"]
        lines += [
            f"| {c} | {n}人（{n / common.people * 100:.0f}%） |" for c, n in common.phrases[:15]
        ]
        lines.append("")
    interests = own_interests(speakers)
    lines += [
        "### 4. 相手にない自分の趣味を、会話で話題にしたか",
        "",
        (
            f"相手にない趣味がある AI のべ {interests.eligible} のうち、1つ以上を話題にしたのは "
            f"{interests.mentioned / interests.eligible * 100:.0f}%"
            f"（{interests.mentioned}/{interests.eligible}）。"
            f"話題にした趣味の割合は、平均 {interests.mean_share * 100:.0f}%。"
            if interests.eligible
            else "相手にない趣味がある AI はいません。"
        ),
        "",
    ]
    traits = added_traits(speakers)
    lines += [
        "### 5. 人物像の文章に、回答にない性格の言葉が足されていないか",
        "",
        (
            f"Claude が書いた人物像 {traits.written} のうち、回答（自由記述）にない性格の言葉"
            f"（{len(TRAIT_WORDS)}語で数える）が入っていたのは "
            f"{traits.with_added / traits.written * 100:.0f}%"
            f"（{traits.with_added}/{traits.written}）。"
            if traits.written
            else "Claude が書いた人物像はありません（テンプレートの文章だけ）。"
        ),
        "",
    ]
    if not aggregate_only and traits.words:
        lines += ["| 言葉 | 入っていた人物像 |", "| --- | --- |"]
        lines += [f"| {w} | {n} |" for w, n in traits.words[:10]]
        lines.append("")
    return "\n".join(lines).rstrip() + "\n"


def main() -> int:
    parser = argparse.ArgumentParser(description="AI の話し方（設定どおりか・似かよい）を数える")
    parser.add_argument("--flow", type=Path, default=DEFAULT_FLOW)
    parser.add_argument("--variant", default="baseline")
    parser.add_argument("--split", choices=SPLITS, help="train（改善用）か test（確かめ用）だけ")
    parser.add_argument(
        "--aggregate-only", action="store_true", help="数字だけ（言い回しや言葉の例を出さない）"
    )
    args = parser.parse_args()
    print(render(args.flow, args.variant, args.split, args.aggregate_only), end="")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
