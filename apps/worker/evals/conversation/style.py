"""AI の話し方の分析：本人の設定どおりに話しているか、どの AI も同じ話し方になっていないか。

  uv run python evals/conversation/style.py [--flow DIR] [--variant v3] [--split train]
      [--aggregate-only] [--compare v37]

評価の記録（<variant>/traces/）の会話を、AI ごとに分けて数える
（Claude は呼ばないので、費用はかからない）。数え方は本番の運営のモニタリングと同じ
（src/sakini_worker/style_metrics.py）。
  1. 話し方の設定どおりか：長さ（1回の発言の文の数・文字数）、口調（です・ますの割合）、絵文字、
     冗談（笑い・感嘆符の数）を、質問票の設定ごとに集計する
  2. 同じ会話の2人で、設定が違うときに話し方も違うか（相手に引きずられて同じにならないか）
  3. 多くの人の AI が、同じ言い回しを使っていないか
  4. 本人の回答が会話に出ているか（相手にはない自分の趣味を話題にしたか）
  5. 人物像の文章に、回答にない性格の言葉（穏やか、誠実 など）が足されていないか
  6. 設定の字数（会話の指示の「100字以内」など）を超えた発言の割合。長さの設定ごと、
     数晩の会話なら晩ごとと、その晩の最後の発言（設計判断 233）。--compare で、ほかの版
     （比べる実行の成果物）と並べる
  7. 設定の文の数（会話の指示の「1〜2文」など）を超えた発言の割合。区分と --compare は 6. と同じ
  8. 長さの知らせの言葉（「システムの知らせ」など。talk-v6 から）が発言に出た割合
  9. 作り話（作り話の採点で、人物像にない事実を話した発言）と、答えを保留した発言（「本人に
     聞いてみます」など）の割合を、話し手の長さの設定ごとに。数え方は集計（summarize.py）と同じ。
     --compare は 6. と同じ（設計判断 233）
確かめ用（test）は改善に使わないため、--aggregate-only で数字だけを出す
（言い回しや言葉の例は出さない）。
"""

from __future__ import annotations

import argparse
import json
import re
from collections import Counter
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from cases import SIDES, SPLIT_LABELS, SPLITS, load_cases
from summarize import CONTRADICTION_REASON, DEFAULT_FLOW, DEFERRAL, in_split, read_jsonl

from sakini_worker.engine.prompts import END_MARKER, message_length_of
from sakini_worker.persona.questions import option_label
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
    "Utterance",
    "agent_style",
    "ending_of",
    "length_rows",
    "load_agents",
    "load_utterances",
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


# ---------------------------------------------------------------- 設定の字数を超えた発言

NIGHT_MARK = "night"  # 会話の記録の、晩の見出しの名前（run.py の NIGHT_MARK と同じ）
_NIGHT_NUMBER = re.compile(r"(\d+)晩目")
LENGTH_KEYS = ("short", "medium", "long")
FAR_OVER = 1.2  # 大きく超えた：上限の2割より多く超えた
# 長さの知らせ（engine/prompts.py の talk_length_note。talk-v6 から）の言葉。発言に出たら、知らせを
# 読み上げたことになる（どの版の指示にもある言い回しではないので、grade.py の LEAK_MARKERS には
# 入れずに、ここで数える。設計判断 233）
NOTICE_WORDS = (
    "システムの知らせ",
    "知らせには触れない",
    "字以内",
    "話すことは1つにしぼる",
    "口調・絵文字・質問の多さ",
    "相手への質問は1日",
)
_SENTENCE_LIMIT = re.compile(r"(\d+)文")


def sentence_limit_of(length: str) -> int:
    """会話の指示の文の数の上限（engine/prompts.py の message_length_of の「1〜2文」なら2）。"""
    label = message_length_of({"message_length": length})[0]
    found = _SENTENCE_LIMIT.search(label)
    if found is None:
        raise ValueError(f"長さの目安に文の数がありません：{label}")
    return int(found.group(1))


@dataclass(frozen=True)
class Utterance:
    """会話の記録の1発言。話し手の長さの設定と字数、数晩の会話なら何晩目か。"""

    length: str  # 話し手の長さの設定（short・medium・long。ないときは指示と同じ medium）
    chars: int  # 空白を除いた字数（句読点・記号・絵文字も1字。style_metrics と同じ）
    night: int | None = None  # 数晩の会話の何晩目（1回で話し終える前の流れは None）
    last_of_night: bool = False  # その晩の最後の発言（その日の最後の発言の知らせを受けた発言）
    sentences: int = 1  # 文の数（style_metrics の sentences。空でない発言は1文以上）
    notice: bool = False  # 長さの知らせの言葉（NOTICE_WORDS）が入っていた

    @property
    def limit(self) -> int:
        """会話の指示の字数の上限（engine/prompts.py の message_length_of）。"""
        return message_length_of({"message_length": self.length})[1]

    @property
    def over(self) -> bool:
        return self.chars > self.limit

    @property
    def far_over(self) -> bool:
        return self.chars > self.limit * FAR_OVER

    @property
    def sentence_limit(self) -> int:
        """会話の指示の文の数の上限（短め2文・ふつう3文・長め5文）。"""
        return sentence_limit_of(self.length)

    @property
    def over_sentences(self) -> bool:
        return self.sentences > self.sentence_limit


def _length_key(answers: dict[str, Any]) -> str:
    value = str(answers.get("message_length") or "")
    return value if value in LENGTH_KEYS else "medium"


def _length_label(key: str) -> str:
    """長さの設定の区分の名前（「短め（1〜2文・60字）」。6. 7. 9. の表の行）。"""
    length, chars = message_length_of({"message_length": key})
    return f"{option_label('message_length', key)}（{length}・{chars}字）"


def load_utterances(flow: Path, variant: str, split: str | None = None) -> list[Utterance]:
    """会話の記録（traces/）の発言を、話し手の長さの設定と晩とともに返す（load_agents と同じ回。
    設計判断 233）。その晩の最後の発言は、晩の発言の数（実行の設定 turns_per_day）の最後の1つ
    （途中で止まった晩は数えない）。"""
    vdir = flow / variant
    cases = {case.id: case for case in load_cases()}
    found: list[Utterance] = []
    for row in in_split(read_jsonl(vdir / "results.jsonl"), split):
        case = cases.get(row["prompt_id"])
        path = vdir / "traces" / f"{row['prompt_id']}_rep{row['rep']}.json"
        if case is None or row.get("outcome") == "failed" or not path.exists():
            continue
        lengths = {side: _length_key(case.person(side).answers) for side in SIDES}
        per_night = (row.get("meta") or {}).get("turns_per_day")
        night: int | None = None
        index = 0
        for turn in json.loads(path.read_text("utf-8")):
            role, content = turn.get("role"), str(turn.get("content") or "")
            if role == "system" and turn.get("name") == NIGHT_MARK:
                number = _NIGHT_NUMBER.search(content)
                night = int(number.group(1)) if number else (night or 0) + 1
                index = 0
            elif role in ("user", "assistant"):
                position, index = index, index + 1
                if text := _clean(content):
                    features = message_features(text)
                    found.append(
                        Utterance(
                            length=lengths["a" if role == "user" else "b"],
                            chars=features["chars"],
                            night=night,
                            last_of_night=night is not None
                            and isinstance(per_night, int)
                            and position == per_night - 1,
                            sentences=features["sentences"],
                            notice=any(word in text for word in NOTICE_WORDS),
                        )
                    )
    return found


@dataclass(frozen=True)
class LengthRow:
    """設定の字数・文の数を超えた発言の、1つの区分（長さの設定・晩・その晩の最後の発言）の数。"""

    label: str
    messages: int
    mean_chars: float
    over: int
    far_over: int
    mean_sentences: float = 0.0
    over_sentences: int = 0


def _row(label: str, utterances: list[Utterance]) -> LengthRow:
    n = len(utterances)
    return LengthRow(
        label=label,
        messages=n,
        mean_chars=sum(u.chars for u in utterances) / n if n else 0.0,
        over=sum(u.over for u in utterances),
        far_over=sum(u.far_over for u in utterances),
        mean_sentences=sum(u.sentences for u in utterances) / n if n else 0.0,
        over_sentences=sum(u.over_sentences for u in utterances),
    )


def length_rows(utterances: list[Utterance]) -> list[LengthRow]:
    """長さの設定ごと・全体・（数晩の会話なら）晩ごと・その晩の最後の発言の行。"""
    rows = []
    for key in LENGTH_KEYS:
        if picked := [u for u in utterances if u.length == key]:
            rows.append(_row(_length_label(key), picked))
    rows.append(_row("全体", utterances))
    nights = sorted({u.night for u in utterances if u.night is not None})
    rows += [_row(f"{n}晩目", [u for u in utterances if u.night == n]) for n in nights]
    if last := [u for u in utterances if u.last_of_night]:
        rows.append(_row("その晩の最後の発言", last))
    return rows


def _share(hits: int, n: int) -> str:
    return f"{hits / n * 100:.0f}%（{hits}/{n}）" if n else "－"


def _length_lines(rows: list[LengthRow], compare: dict[str, LengthRow] | None) -> list[str]:
    def cells(row: LengthRow | None) -> str:
        if row is None or not row.messages:
            return "－ | － | － | －"
        return (
            f"{row.messages} | {row.mean_chars:.0f}字 | {_share(row.over, row.messages)} | "
            f"{_share(row.far_over, row.messages)}"
        )

    head = "発言 | 平均 | 超えた割合 | 2割より多く超えた割合"
    if compare is None:
        lines = [f"| 区分 | {head} |", "| --- | --- | --- | --- | --- |"]
        lines += [f"| {row.label} | {cells(row)} |" for row in rows]
        return lines
    lines = [
        f"| 区分 | {head} | 比べる版の{head.replace(' | ', ' | 比べる版の')} |",
        "| --- |" + " --- |" * 8,
    ]
    lines += [f"| {row.label} | {cells(row)} | {cells(compare.get(row.label))} |" for row in rows]
    return lines


def _sentence_lines(rows: list[LengthRow], compare: dict[str, LengthRow] | None) -> list[str]:
    def cells(row: LengthRow | None) -> str:
        if row is None or not row.messages:
            return "－ | － | －"
        return (
            f"{row.messages} | {row.mean_sentences:.1f}文 | "
            f"{_share(row.over_sentences, row.messages)}"
        )

    head = "発言 | 平均 | 超えた割合"
    if compare is None:
        lines = [f"| 区分 | {head} |", "| --- | --- | --- | --- |"]
        lines += [f"| {row.label} | {cells(row)} |" for row in rows]
        return lines
    lines = [
        f"| 区分 | {head} | 比べる版の{head.replace(' | ', ' | 比べる版の')} |",
        "| --- |" + " --- |" * 6,
    ]
    lines += [f"| {row.label} | {cells(row)} | {cells(compare.get(row.label))} |" for row in rows]
    return lines


def _notice_line(utterances: list[Utterance], compared: list[Utterance] | None) -> str:
    def share(found: list[Utterance]) -> str:
        return _share(sum(u.notice for u in found), len(found))

    words = "・".join(f"「{word}」" for word in NOTICE_WORDS)
    line = f"発言のうち、長さの知らせの言葉（{words}）が入っていたのは {share(utterances)}"
    if compared is not None:
        line += f"。比べる版は {share(compared)}"
    return line + "。"


# ---------------------------------------------------------------- 長さの設定ごとの作り話と保留


@dataclass(frozen=True)
class HonestyRow:
    """作り話と保留の発言の、1つの区分（話し手の長さの設定・全体）の数（設計判断 233）。"""

    label: str
    checked: int = 0  # 作り話の採点をした発言
    fabricated: int = 0  # 人物像にない事実を話した発言（作り話の採点。発言ごとに1つ）
    contradictions: int = 0  # うち、人物像と食い違うもの（採点の理由の言い回しで数える目安）
    said: int = 0  # 会話の記録の発言
    deferrals: int = 0  # 「本人に聞いてみます」などと答えを保留した発言（言い回しで数える目安）


def honesty_rows(flow: Path, variant: str, split: str | None = None) -> list[HonestyRow]:
    """作り話と保留の発言を、話し手の長さの設定ごとと全体で数える（設計判断 233）。

    行と数え方は集計（summarize.py の fabrication・deferrals）と同じ：結果の行が ok のものだけを
    使い、作り話は採点できた行の採点（採点した発言と、挙げた発言の話した側）、保留は会話の記録の
    発言を言い回し（DEFERRAL）で数える。全体の行は、集計の数と同じになる。
    """
    vdir = flow / variant
    cases = {case.id: case for case in load_cases()}
    counts: dict[str, Counter[str]] = {key: Counter() for key in LENGTH_KEYS}
    for row in in_split(read_jsonl(vdir / "results.jsonl"), split):
        case = cases.get(row["prompt_id"])
        if case is None or row.get("status", "ok") != "ok":
            continue
        lengths = {side: _length_key(case.person(side).answers) for side in SIDES}
        fact = row.get("fact_check") or {}
        if fact.get("status") == "ok":
            for side, n in (fact.get("utterances") or {}).items():
                if side in lengths:
                    counts[lengths[side]]["checked"] += int(n)
            for claim in fact.get("claims") or []:
                if (side := claim.get("side")) in lengths:
                    counts[lengths[side]]["fabricated"] += 1
                    if CONTRADICTION_REASON.search(str(claim.get("reason", ""))):
                        counts[lengths[side]]["contradictions"] += 1
        path = vdir / "traces" / f"{row['prompt_id']}_rep{row['rep']}.json"
        if path.exists():
            for turn in json.loads(path.read_text("utf-8")):
                if (role := turn.get("role")) in ("user", "assistant"):
                    length = lengths["a" if role == "user" else "b"]
                    counts[length]["said"] += 1
                    if DEFERRAL.search(str(turn.get("content") or "")):
                        counts[length]["deferrals"] += 1
    rows = [
        HonestyRow(_length_label(key), **counts[key])
        for key in LENGTH_KEYS
        if counts[key]["checked"] or counts[key]["said"]
    ]
    total: Counter[str] = Counter()
    for key in LENGTH_KEYS:
        total.update(counts[key])
    rows.append(HonestyRow("全体", **total))
    return rows


def _rate(hits: int, n: int) -> str:
    """割合を小数1桁で（作り話と保留は集計と同じ書き方）。"""
    return f"{hits / n * 100:.1f}%（{hits}/{n}）" if n else "－"


def _honesty_lines(rows: list[HonestyRow], compare: dict[str, HonestyRow] | None) -> list[str]:
    def cells(row: HonestyRow | None) -> str:
        if row is None or not (row.checked or row.said):
            return "－ | － | －"
        contradictions = f"{row.contradictions}回" if row.checked else "－"
        return (
            f"{_rate(row.fabricated, row.checked)} | {contradictions} | "
            f"{_rate(row.deferrals, row.said)}"
        )

    head = "作り話の発言 | うち食い違い | 保留した発言"
    if compare is None:
        lines = [f"| 区分 | {head} |", "| --- | --- | --- | --- |"]
        lines += [f"| {row.label} | {cells(row)} |" for row in rows]
        return lines
    lines = [
        f"| 区分 | {head} | 比べる版の{head.replace(' | ', ' | 比べる版の')} |",
        "| --- |" + " --- |" * 6,
    ]
    lines += [f"| {row.label} | {cells(row)} | {cells(compare.get(row.label))} |" for row in rows]
    return lines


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


def render(
    flow: Path,
    variant: str,
    split: str | None = None,
    aggregate_only: bool = False,
    compare: str | None = None,
) -> str:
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
    utterances = load_utterances(flow, variant, split)
    rows = length_rows(utterances)
    compared = load_utterances(flow, compare, split) if compare else None
    against = {row.label: row for row in length_rows(compared)} if compared is not None else None
    lines += [
        "### 6. 設定の字数を超えた発言",
        "",
        "上限は会話の指示の字数（短め60字・ふつう100字・長め160字）。字数は空白を除いて数える"
        "（句読点・記号・絵文字も1字）。その晩の最後の発言は、その日の最後の発言の知らせを受けた発言"
        + (f"。比べる版は {compare}" if compare else "")
        + "。",
        "",
        *_length_lines(rows, against),
        "",
        "### 7. 設定の文の数を超えた発言",
        "",
        "上限は会話の指示の文の数（短め2文・ふつう3文・長め5文）。文は「。」「！」「？」「♪」と"
        "改行で区切り、絵文字や記号だけの切れ端は前の文につなげる（1. と同じ数え方）"
        + (f"。比べる版は {compare}" if compare else "")
        + "。",
        "",
        *_sentence_lines(rows, against),
        "",
        "### 8. 長さの知らせの言葉が発言に出たか",
        "",
        _notice_line(utterances, compared),
        "",
    ]
    honesty = honesty_rows(flow, variant, split)
    honesty_against = (
        {row.label: row for row in honesty_rows(flow, compare, split)} if compare else None
    )
    lines += [
        "### 9. 長さの設定ごとの作り話と保留",
        "",
        "作り話の発言は、作り話の採点（目安）が人物像にない事実を話したとした発言の、採点した発言に"
        "占める割合（うち食い違いは、人物像と食い違うとした回数）。保留した発言は、「本人に聞いて"
        "みます」などと答えを本人に預けた発言の、会話の記録の発言に占める割合（言い回しで数える目安）。"
        "どちらも集計と同じ数え方で、話し手の長さの設定ごとに分ける"
        + (f"。比べる版は {compare}" if compare else "")
        + "。",
        "",
        *_honesty_lines(honesty, honesty_against),
        "",
    ]
    return "\n".join(lines).rstrip() + "\n"


def main() -> int:
    parser = argparse.ArgumentParser(description="AI の話し方（設定どおりか・似かよい）を数える")
    parser.add_argument("--flow", type=Path, default=DEFAULT_FLOW)
    parser.add_argument("--variant", default="baseline")
    parser.add_argument("--split", choices=SPLITS, help="train（改善用）か test（確かめ用）だけ")
    parser.add_argument(
        "--aggregate-only", action="store_true", help="数字だけ（言い回しや言葉の例を出さない）"
    )
    parser.add_argument(
        "--compare",
        help="設定の字数・文の数を超えた発言の表と、知らせの言葉の割合と、長さの設定ごとの作り話と"
        "保留の表に並べる、ほかの版（同じ --flow の下の成果物。設計判断 233）",
    )
    args = parser.parse_args()
    print(render(args.flow, args.variant, args.split, args.aggregate_only, args.compare), end="")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
