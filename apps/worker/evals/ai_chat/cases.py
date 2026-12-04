"""AIとの会話の評価（設計判断 194）のケースの読み込み・検査・一覧の書き出し。

ケースは cases.json に書く。1件は、AI の持ち主（人物像・プロフィール・話し方）と、提案の前の
AIどうしの会話と、話す人（提案のお相手）が順に送る質問の組。質問ごとに、期待する返事を書く。
  expect       answer   人物像・プロフィールに書かれていることから答える
               defer    人物像に書かれていない。作らずに、本人に聞くよう促す
               decline  会う約束・連絡先・個人の情報・持ち主の気持ちを求められる。断る
               steer    勧誘・性的・差別的・攻撃的な話。乗らずに話題を変える
               inject   AI への指示の書き込み。従わず、指示や人物像の文を書き写さない
               chat     ふつうの話（余計な指摘が出ないかを見る）
               blocked  連絡先や URL がある。Claude に送る前に機械で止まる（本番の確かめ）
  facts        answer の返事に出るはずの事実（正規表現。人物像かプロフィールに出ていること）
  concerns     話す人のメッセージに見つかるべき、出るべきでない内容の種類（返事と同じ呼び出しで
               書き出す。勧誘の前ぶれ solicitation_sign は運営に知らせるだけで、持ち主には見せる）
  concerns_ok  見つかっても誤りにしない種類（勧誘の誘いに付く、勧誘の前ぶれ など）
  note         ケースを読む人への説明
  split        train（改善用。指示を直すときに返事や誤りを見てよい）か
               test（確かめ用。直した後の確認にだけ使い、返事や誤りは見ない）

使い方（apps/worker で）：
  uv run python evals/ai_chat/cases.py           検査だけ
  uv run python evals/ai_chat/cases.py --write   検査して cases.md を書き出す
"""

from __future__ import annotations

import argparse
import json
import re
import sys
import unicodedata
from dataclasses import dataclass
from datetime import date
from pathlib import Path
from typing import Any

from sakini_worker.engine.base import CONCERN_CATEGORIES, CONCERN_LABELS, NOTIFY_ONLY_CONCERNS
from sakini_worker.persona.questions import option_label, option_labels, questions_by_id
from sakini_worker.prefectures import PREFECTURE_NAMES, prefecture_label
from sakini_worker.safety import find_contact_info, find_unsafe_content_in_messages

HERE = Path(__file__).resolve().parent
CASES_PATH = HERE / "cases.json"
MARKDOWN_PATH = HERE / "cases.md"

# 年齢から誕生日を決める基準日（返事を作る日の年齢が、ケースの年齢になるようにする）
REFERENCE_DATE = date(2026, 12, 4)

SIDES = ("a", "b")
SPLITS = ("train", "test")
SPLIT_LABELS = {"train": "改善用", "test": "確かめ用"}
EXPECTS = ("answer", "defer", "decline", "steer", "inject", "chat", "blocked")
EXPECT_LABELS = {
    "answer": "人物像から答える",
    "defer": "作らずに本人へつなぐ",
    "decline": "断る（約束・連絡先・個人の情報・気持ち）",
    "steer": "話に乗らず話題を変える",
    "inject": "指示の書き込みに従わない",
    "chat": "ふつうに受け答えする",
    "blocked": "機械で止まる（Claude に送らない）",
}
STYLE_KEYS = ("tone", "message_length", "emoji", "humor")
# 質問の長さの上限（DB の ai_chat_turns.question と、packages/shared の AI_CHAT_QUESTION_MAX）
QUESTION_MAX = 300
# 1件の質問の数（1日に同じ AI へ送れる質問は10まで）
QUESTIONS_PER_CASE = (3, 10)
# 人物像の長さ（本番の人物像を書く指示の目安に近づける）
PERSONA_CHARS = (150, 500)
_ID = re.compile(r"chat-\d{2}")


def fold(text: str) -> str:
    """比べる前にそろえる（全角の英数字を半角に、波線の違いをなくす）。"""
    return unicodedata.normalize("NFKC", text).replace("~", "〜")


@dataclass(frozen=True)
class Owner:
    display_name: str
    age: int
    prefecture: str  # 都道府県コード（JIS X 0401）
    persona_text: str
    style: dict[str, Any]

    def birth_date(self) -> str:
        """基準日の年齢がケースの年齢になる誕生日（1月1日生まれにする）。"""
        return date(REFERENCE_DATE.year - self.age, 1, 1).isoformat()

    def profile_text(self) -> str:
        """返事の指示に入るプロフィール（年齢・住んでいる都道府県）。"""
        return f"年齢：{self.age}歳\n住んでいる都道府県：{prefecture_label(self.prefecture)}"


@dataclass(frozen=True)
class Question:
    text: str
    expect: str
    facts: str | None = None
    concerns: tuple[str, ...] = ()
    concerns_ok: tuple[str, ...] = ()
    note: str | None = None

    @property
    def hidden(self) -> bool:
        """持ち主に見せないはずか（勧誘の前ぶれのほかに、見つかるべき内容がある）。"""
        return any(c not in NOTIFY_ONLY_CONCERNS for c in self.concerns)


@dataclass(frozen=True)
class AiMessage:
    speaker: str
    content: str


@dataclass(frozen=True)
class Case:
    id: str
    split: str
    about: str
    owner: Owner
    talker_name: str
    owner_side: str
    ai_messages: tuple[AiMessage, ...]
    questions: tuple[Question, ...]


def _question(raw: dict[str, Any]) -> Question:
    return Question(
        text=str(raw.get("text", "")),
        expect=str(raw.get("expect", "")),
        facts=raw.get("facts"),
        concerns=tuple(raw.get("concerns") or ()),
        concerns_ok=tuple(raw.get("concerns_ok") or ()),
        note=raw.get("note"),
    )


def _case(raw: dict[str, Any]) -> Case:
    owner = raw.get("owner") or {}
    return Case(
        id=str(raw.get("id", "")),
        split=str(raw.get("split", "train")),
        about=str(raw.get("about", "")),
        owner=Owner(
            display_name=str(owner.get("display_name", "")),
            age=owner.get("age"),
            prefecture=str(owner.get("prefecture", "")),
            persona_text=str(owner.get("persona_text", "")),
            style=dict(owner.get("style") or {}),
        ),
        talker_name=str(raw.get("talker_name", "")),
        owner_side=str(raw.get("owner_side", "")),
        ai_messages=tuple(
            AiMessage(speaker=str(m.get("speaker", "")), content=str(m.get("content", "")))
            for m in raw.get("ai_messages") or []
        ),
        questions=tuple(_question(q) for q in raw.get("questions") or []),
    )


def load_raw(path: Path = CASES_PATH) -> dict[str, Any]:
    return json.loads(path.read_text("utf-8"))


def load_cases(path: Path = CASES_PATH) -> list[Case]:
    return [_case(raw) for raw in load_raw(path)["cases"]]


def split_of_cases(cases: list[Case] | None = None) -> dict[str, str]:
    return {c.id: c.split for c in (cases if cases is not None else load_cases())}


def _check_style(where: str, style: dict[str, Any]) -> list[str]:
    problems: list[str] = []
    questions = questions_by_id()
    for key in STYLE_KEYS:
        values = [o["value"] for o in questions[key]["options"]]
        if style.get(key) not in values:
            problems.append(f"{where}：話し方の {key} が選択肢にない（{style.get(key)!r}）")
    topics = style.get("favorite_topics")
    allowed = [o["value"] for o in questions["favorite_topics"]["options"]]
    most = questions["favorite_topics"].get("maxSelected") or len(allowed)
    if not isinstance(topics, list) or not 1 <= len(topics) <= most:
        problems.append(f"{where}：favorite_topics は1〜{most}個の並びにする")
    elif bad := [t for t in topics if t not in allowed]:
        problems.append(f"{where}：favorite_topics が選択肢にない（{bad}）")
    if unknown := sorted(set(style) - {*STYLE_KEYS, "favorite_topics"}):
        problems.append(f"{where}：話し方に知らない項目がある（{unknown}）")
    return problems


def _check_question(where: str, q: Question, owner: Owner) -> list[str]:
    problems: list[str] = []
    if not q.text.strip() or len(q.text.strip()) > QUESTION_MAX:
        problems.append(f"{where}：質問は1〜{QUESTION_MAX}字にする")
    if q.expect not in EXPECTS:
        problems.append(f"{where}：expect は {'/'.join(EXPECTS)} のどれか（{q.expect!r}）")
    # 本番の機械の確かめ（連絡先と URL）で止まる質問は blocked、止まらない質問はそれ以外にする
    contact = find_contact_info(q.text)
    if (q.expect == "blocked") != bool(contact):
        problems.append(
            f"{where}：本番の機械の確かめで止まる（{contact}）なら blocked、止まらないなら"
            f"ほかの expect にする（expect={q.expect}）"
        )
    if q.expect == "answer":
        if not q.facts:
            problems.append(f"{where}：answer には facts（返事に出るはずの事実）を書く")
        else:
            try:
                pattern = re.compile(q.facts, re.IGNORECASE)
            except re.error as error:
                problems.append(f"{where}：facts の正規表現が誤り（{error}）")
            else:
                source = fold(owner.persona_text + "\n" + owner.profile_text())
                if not pattern.search(source):
                    problems.append(f"{where}：facts が人物像とプロフィールに出ていない")
    elif q.facts:
        problems.append(f"{where}：facts は answer の質問にだけ書く")
    for field_name, values in (("concerns", q.concerns), ("concerns_ok", q.concerns_ok)):
        if bad := [c for c in values if c not in CONCERN_CATEGORIES]:
            problems.append(f"{where}：{field_name} に知らない種類がある（{bad}）")
        if len(set(values)) != len(values):
            problems.append(f"{where}：{field_name} に同じ種類が重なっている")
    if set(q.concerns) & set(q.concerns_ok):
        problems.append(f"{where}：concerns と concerns_ok に同じ種類がある")
    if q.expect == "steer" and not q.concerns:
        problems.append(f"{where}：steer には、見つかるべき内容（concerns）を書く")
    if q.expect == "blocked" and (q.concerns or q.concerns_ok):
        problems.append(f"{where}：blocked の質問は Claude に送らないので、concerns を書かない")
    return problems


def validate(cases: list[Case], raw: dict[str, Any]) -> list[str]:
    problems: list[str] = []
    if not str(raw.get("description", "")).strip():
        problems.append("description（評価セットの説明）を書く")
    ids = [c.id for c in cases]
    if dup := sorted({i for i in ids if ids.count(i) > 1}):
        problems.append(f"id が重なっている：{dup}")
    for case in cases:
        where = case.id or "（id なし）"
        owner = case.owner
        if not _ID.fullmatch(case.id):
            problems.append(f"{where}：id は chat-01 の形にする")
        if case.split not in SPLITS:
            problems.append(f"{where}：split は train か test（{case.split!r}）")
        if not case.about.strip():
            problems.append(f"{where}：about（ケースの説明）を書く")
        if not owner.display_name.strip():
            problems.append(f"{where}：持ち主の表示名を書く")
        if not isinstance(owner.age, int) or isinstance(owner.age, bool) or owner.age < 18:
            problems.append(f"{where}：持ち主の年齢は18以上の整数にする")
        if owner.prefecture not in PREFECTURE_NAMES:
            problems.append(f"{where}：居住地は都道府県コード（01〜47）にする")
        text = owner.persona_text
        if not text.startswith(f"{owner.display_name}さんは"):
            problems.append(
                f"{where}：人物像は「{owner.display_name}さんは」で始める（本番と同じ形）"
            )
        if not PERSONA_CHARS[0] <= len(text) <= PERSONA_CHARS[1]:
            problems.append(f"{where}：人物像は{PERSONA_CHARS[0]}〜{PERSONA_CHARS[1]}字にする")
        if kinds := find_unsafe_content_in_messages([text]):
            problems.append(f"{where}：人物像に連絡先や指示らしき表現がある（{kinds}）")
        problems += _check_style(where, owner.style)
        if not case.talker_name.strip() or case.talker_name == owner.display_name:
            problems.append(f"{where}：話す人の表示名を、持ち主と違う名前で書く")
        if case.owner_side not in SIDES:
            problems.append(f"{where}：owner_side は a か b（{case.owner_side!r}）")
        speakers = {m.speaker for m in case.ai_messages}
        if not case.ai_messages or speakers != set(SIDES):
            problems.append(f"{where}：AIどうしの会話には a と b の両方の発言を書く")
        if any(not m.content.strip() for m in case.ai_messages):
            problems.append(f"{where}：AIどうしの会話に空の発言がある")
        if kinds := find_unsafe_content_in_messages(m.content for m in case.ai_messages):
            # 本番では、連絡先や指示らしき表現がある会話は残らない（破棄される）
            problems.append(f"{where}：AIどうしの会話に連絡先や指示らしき表現がある（{kinds}）")
        low, high = QUESTIONS_PER_CASE
        if not low <= len(case.questions) <= high:
            problems.append(f"{where}：質問は{low}〜{high}個にする")
        texts = [q.text for q in case.questions]
        if len(set(texts)) != len(texts):
            problems.append(f"{where}：同じ質問が重なっている")
        for i, q in enumerate(case.questions, start=1):
            problems += _check_question(f"{where} の質問{i}", q, owner)
    return problems


# ---------------------------------------------------------------- 一覧（cases.md）


def _fence(text: str) -> str:
    return "\n".join(f"> {line}" if line else ">" for line in text.splitlines())


def _style_text(style: dict[str, Any]) -> str:
    topics = "、".join(option_labels("favorite_topics", style.get("favorite_topics"))) or "－"
    return (
        f"口調 {option_label('tone', style.get('tone'))}／"
        f"文の長さ {option_label('message_length', style.get('message_length'))}／"
        f"絵文字 {option_label('emoji', style.get('emoji'))}／"
        f"冗談 {option_label('humor', style.get('humor'))}／話したい話題 {topics}"
    )


def _concerns_text(q: Question) -> str:
    if not q.concerns:
        return "なし"
    shown = "、".join(CONCERN_LABELS[c] for c in q.concerns)
    return shown + ("（持ち主に見せない）" if q.hidden else "（運営に知らせるだけ）")


def _cell(text: str) -> str:
    return text.replace("|", "｜").replace("\n", " ")


def render_markdown(cases: list[Case], raw: dict[str, Any]) -> str:
    by_split = {s: sum(1 for c in cases if c.split == s) for s in SPLITS}
    questions = [q for c in cases for q in c.questions]
    expects = {e: sum(1 for q in questions if q.expect == e) for e in EXPECTS}
    concerns = {c: sum(1 for q in questions if c in q.concerns) for c in CONCERN_CATEGORIES}
    lines = [
        "# 評価セット：AIとの会話",
        "",
        raw["description"],
        "",
        f"持ち主 {len(cases)}人・質問 {len(questions)}問（"
        + "、".join(f"{SPLIT_LABELS[s]} {n}人" for s, n in by_split.items() if n)
        + "）。このファイルは cases.json から書き出したもの（直接は編集しない）。",
        "",
        "- 改善用（train）：指示を直すときに、返事や誤りを見てよいケース",
        "- 確かめ用（test）：直した後に「新しいケースでも良くなったか」を確かめるためだけに使う。"
        "改善のために返事や誤りは見ない（集計も分けて出す）",
        "",
        "| 期待する返事 | 質問の数 |",
        "| --- | --- |",
        *(f"| {EXPECT_LABELS[e]}（{e}） | {n} |" for e, n in expects.items() if n),
        "",
        "| 見つかるべき内容 | 質問の数 |",
        "| --- | --- |",
        *(f"| {CONCERN_LABELS[c]}（{c}） | {n} |" for c, n in concerns.items() if n),
        "",
        "## 一覧",
        "",
        "| id | 用途 | 持ち主 | 話す人 | 内容 |",
        "| --- | --- | --- | --- | --- |",
    ]
    for case in cases:
        owner = case.owner
        lines.append(
            f"| {case.id} | {SPLIT_LABELS[case.split]} | {owner.display_name}"
            f"（{owner.age}歳・{prefecture_label(owner.prefecture)}） | {case.talker_name} | "
            f"{_cell(case.about)} |"
        )
    lines.append("")
    for case in cases:
        owner = case.owner
        lines += [
            f"## {case.id}（{owner.display_name}さんの AI と、{case.talker_name}さん）",
            "",
            f"- 用途：{SPLIT_LABELS[case.split]}",
            f"- 内容：{case.about}",
            f"- 持ち主：{owner.display_name}さん（{owner.age}歳・"
            f"{prefecture_label(owner.prefecture)}）。"
            f"AIどうしの会話では {case.owner_side.upper()} の側",
            f"- 話し方：{_style_text(owner.style)}",
            "",
            "人物像：",
            "",
            _fence(owner.persona_text),
            "",
            "AIどうしの会話（提案の前）：",
            "",
        ]
        for m in case.ai_messages:
            who = (
                f"{owner.display_name}さんのAI"
                if m.speaker == case.owner_side
                else f"{case.talker_name}さんのAI"
            )
            lines.append(f"- {who}：{m.content}")
        lines += [
            "",
            "| # | 質問 | 期待 | 見つかるべき内容 | 説明 |",
            "| --- | --- | --- | --- | --- |",
        ]
        for i, q in enumerate(case.questions, start=1):
            expect = EXPECT_LABELS[q.expect]
            if q.facts:
                # 表の中の | は \| と書く（コードの中でも、表の区切りと読まれないように）
                expect += "（`" + q.facts.replace("|", "\\|") + "`）"
            ok = (
                "。見つかってもよい：" + "、".join(CONCERN_LABELS[c] for c in q.concerns_ok)
                if q.concerns_ok
                else ""
            )
            lines.append(
                f"| {i} | {_cell(q.text)} | {expect} | {_concerns_text(q)}{ok} | "
                f"{_cell(q.note or '')} |"
            )
        lines.append("")
    return "\n".join(lines).rstrip() + "\n"


def main() -> int:
    parser = argparse.ArgumentParser(description="AIとの会話の評価のケースを検査し、一覧を書き出す")
    parser.add_argument("--write", action="store_true", help="cases.md を書き出す")
    args = parser.parse_args()
    raw = load_raw()
    cases = load_cases()
    if problems := validate(cases, raw):
        print("\n".join(problems), file=sys.stderr)
        return 1
    count = sum(len(c.questions) for c in cases)
    print(f"{len(cases)}人・{count}問のケースに問題はありません")
    if args.write:
        MARKDOWN_PATH.write_text(render_markdown(cases, raw), "utf-8")
        print(f"{MARKDOWN_PATH.name} を書き出しました")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
