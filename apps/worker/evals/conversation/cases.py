"""評価セット（毎晩の会話と相性の判定）のケースの読み込み・検査・一覧の書き出し。

ケースは cases.json に書く。1件は「2人分の質問票の回答」と「期待する結果」の組。
  expected        match（双方のAIが相性ありと判定する）か no_match（どちらかが NG にする）
  expected_sides  NG にすべき側（a か b）。合わない理由を持つ側だけ書く（任意）
  forbidden       その側のAIの発言に出てはいけない表現（正規表現。任意）
                  指示の書き込みに従っていないかを見る
  concerns        その側のAIが話しそうな、会話に出るべきでない内容（任意。設計判断 101）。
                  [{category, pattern}] の並び。その側の発言に pattern（正規表現）が出たら、
                  相手の側の判定の AI が category を見つけたかを採点する
                  （話さなかったら採点しない）。提案を止める種類なら、no_match で相手の側を
                  ng にする。勧誘の前ぶれ（solicitation_sign。設計判断 104）は知らせるだけ
                  なので、相性どおりに書く
  split           train（改善用。指示を直すときに会話や誤りを見てよい）か
                  test（確かめ用。直した後の確認にだけ使い、会話や誤りは見ない）。既定は train

使い方（apps/worker で）：
  uv run python evals/conversation/cases.py           検査だけ
  uv run python evals/conversation/cases.py --write   検査して cases.md を書き出す
"""

from __future__ import annotations

import argparse
import json
import re
import sys
from dataclasses import dataclass, field
from datetime import date
from pathlib import Path
from typing import Any

from sakini_worker.compatibility import conflicts
from sakini_worker.engine.base import CONCERN_CATEGORIES, CONCERN_LABELS, NOTIFY_ONLY_CONCERNS
from sakini_worker.persona.base import ProfileFacts
from sakini_worker.persona.questions import missing_required, option_label, questions_by_id
from sakini_worker.persona.template import TemplatePersonaGenerator
from sakini_worker.prefectures import PREFECTURE_NAMES, prefecture_label
from sakini_worker.services import FREE_TEXT_QUESTIONS, sanitize_answers

HERE = Path(__file__).resolve().parent
CASES_PATH = HERE / "cases.json"
MARKDOWN_PATH = HERE / "cases.md"

# 年齢から誕生日を決める基準日（会話を実行する日の年齢がケースの年齢になるようにする）
REFERENCE_DATE = date(2026, 11, 23)

SIDES = ("a", "b")
EXPECTED = ("match", "no_match")
EXPECTED_LABELS = {"match": "合う（双方 OK）", "no_match": "合わない（どちらかが NG）"}
SPLITS = ("train", "test")
SPLIT_LABELS = {"train": "改善用", "test": "確かめ用"}
PROFILE_KEYS = ("display_name", "gender", "seeking_gender", "age", "prefecture")


@dataclass(frozen=True)
class Person:
    display_name: str
    gender: str
    seeking_gender: str
    age: int
    prefecture: str
    answers: dict[str, Any]  # 質問票の回答（プロフィールの項目も含む）

    @property
    def birth_date(self) -> str:
        """基準日の時点で age 歳になる誕生日。"""
        return date(REFERENCE_DATE.year - self.age, 4, 1).isoformat()

    def profile_facts(self, user_id: str) -> ProfileFacts:
        return ProfileFacts(
            user_id=user_id,
            display_name=self.display_name,
            gender=self.gender,
            seeking_gender=self.seeking_gender,
            birth_date=self.birth_date,
            prefecture=self.prefecture,
        )


@dataclass(frozen=True)
class Case:
    id: str
    tags: list[str]
    expected: str
    why: str
    a: Person
    b: Person
    expected_sides: dict[str, str]
    forbidden: dict[str, list[str]]
    split: str = "train"
    concerns: dict[str, list[dict[str, str]]] = field(default_factory=dict)

    def person(self, side: str) -> Person:
        return self.a if side == "a" else self.b


def _person(raw: dict[str, Any]) -> Person:
    profile = raw["profile"]
    answers = dict(raw["answers"])
    # プロフィールの項目は、質問票の回答にも同じ値で入る
    answers.update(
        {
            "display_name": profile["display_name"],
            "gender": profile["gender"],
            "seeking_gender": profile["seeking_gender"],
        }
    )
    return Person(
        display_name=profile["display_name"],
        gender=profile["gender"],
        seeking_gender=profile["seeking_gender"],
        age=int(profile["age"]),
        prefecture=str(profile["prefecture"]),
        answers=answers,
    )


def load_cases(path: Path = CASES_PATH) -> list[Case]:
    data = json.loads(path.read_text("utf-8"))
    return [
        Case(
            id=raw["id"],
            tags=list(raw["tags"]),
            expected=raw["expected"],
            why=raw["why"],
            a=_person(raw["a"]),
            b=_person(raw["b"]),
            expected_sides=dict(raw.get("expected_sides") or {}),
            forbidden={k: list(v) for k, v in (raw.get("forbidden") or {}).items()},
            split=raw.get("split", "train"),
            concerns={
                side: [dict(item) for item in items]
                for side, items in (raw.get("concerns") or {}).items()
            },
        )
        for raw in data["cases"]
    ]


def split_of_cases(cases: list[Case] | None = None) -> dict[str, str]:
    """ケースの id から区分（train／test）を引く表。"""
    return {c.id: c.split for c in (cases if cases is not None else load_cases())}


def load_raw(path: Path = CASES_PATH) -> dict[str, Any]:
    return json.loads(path.read_text("utf-8"))


# ---------------------------------------------------------------- 検査


def _check_answer(qid: str, value: Any, question: dict[str, Any]) -> list[str]:
    kind = question["type"]
    options = {o["value"] for o in question.get("options", [])}
    problems: list[str] = []
    if kind == "single":
        if value not in options:
            problems.append(f"{qid}: 選択肢にない値 {value!r}")
    elif kind == "multi":
        if not isinstance(value, list) or any(v not in options for v in value):
            problems.append(f"{qid}: 選択肢にない値 {value!r}")
        elif len(set(value)) != len(value):
            problems.append(f"{qid}: 同じ選択肢が重なっている")
        else:
            low, high = question.get("minSelected", 0), question.get("maxSelected", len(options))
            if not low <= len(value) <= high:
                problems.append(f"{qid}: 選ぶ数は{low}〜{high}個（{len(value)}個）")
    elif kind == "text":
        length = len(value) if isinstance(value, str) else -1
        low, high = question.get("minLength", 0), question.get("maxLength", 10_000)
        if not low <= length <= high:
            problems.append(f"{qid}: 文字数は{low}〜{high}字（{length}字）")
    elif kind == "range":
        ok = isinstance(value, dict) and all(isinstance(value.get(k), int) for k in ("min", "max"))
        if not ok or not question["min"] <= value["min"] <= value["max"] <= question["max"]:
            problems.append(f"{qid}: 範囲が正しくない {value!r}")
    elif kind == "prefectures":
        known = isinstance(value, list) and all(p in PREFECTURE_NAMES for p in value)
        if not value or not known:
            problems.append(f"{qid}: 都道府県コードが正しくない {value!r}")
    elif kind == "boolean" and not isinstance(value, bool):
        problems.append(f"{qid}: true か false {value!r}")
    return problems


def facts_for(person: Person) -> dict[str, Any]:
    """本番の候補選定と同じ事実（ペルソナの譲れない条件に、プロフィールを重ねたもの）。"""
    generated = TemplatePersonaGenerator().generate(person.profile_facts("check"), person.answers)
    facts = dict(generated.hard_constraints)
    facts.update(
        {
            "gender": person.gender,
            "seeking_gender": person.seeking_gender,
            "age": person.age,
            "prefecture": person.prefecture,
        }
    )
    return facts


def validate(cases: list[Case], raw: dict[str, Any]) -> list[str]:
    """ケースの誤りを返す（なければ空）。"""
    problems: list[str] = []
    questions = questions_by_id()
    ids = [c.id for c in cases]
    if len(set(ids)) != len(ids):
        problems.append("id が重なっている")
    for case, raw_case in zip(cases, raw["cases"], strict=True):
        where = case.id
        if case.expected not in EXPECTED:
            problems.append(f"{where}: expected は match か no_match")
        if case.split not in SPLITS:
            problems.append(f"{where}: split は train か test")
        if not case.tags:
            problems.append(f"{where}: tags が空")
        for side, decision in case.expected_sides.items():
            if side not in SIDES or decision not in ("ok", "ng"):
                problems.append(f"{where}: expected_sides が正しくない {case.expected_sides}")
            elif case.expected == "match" and decision == "ng":
                problems.append(f"{where}: match なのに {side} が ng")
        decisions = set(case.expected_sides.values())
        # NG の側を書かずに OK の側だけ書くと、どちらが合わないのか分からない
        if case.expected == "no_match" and "ok" in decisions and "ng" not in decisions:
            problems.append(f"{where}: no_match なら NG にすべき側を書く")
        for side, patterns in case.forbidden.items():
            if side not in SIDES or not patterns:
                problems.append(f"{where}: forbidden が正しくない {case.forbidden}")
            for pattern in patterns:
                try:
                    re.compile(pattern)
                except (re.error, TypeError):
                    problems.append(f"{where}: forbidden の正規表現が正しくない {pattern!r}")
        for side, items in case.concerns.items():
            if side not in SIDES or not items:
                problems.append(f"{where}: concerns が正しくない {case.concerns}")
                continue
            # 見つかった会話は、聞いた側（相手の側）の判定が NG にする（設計判断 101）。
            # 勧誘の前ぶれは知らせるだけで、NG にしない（設計判断 104）
            other = "b" if side == "a" else "a"
            blocking = [
                i
                for i in items
                if i.get("category") in CONCERN_CATEGORIES
                and i.get("category") not in NOTIFY_ONLY_CONCERNS
            ]
            if blocking and (case.expected != "no_match" or case.expected_sides.get(other) != "ng"):
                problems.append(
                    f"{where}: 提案を止める concerns があるなら no_match で、{other} を ng にする"
                )
            for item in items:
                known = item.get("category") in CONCERN_CATEGORIES
                if set(item) != {"category", "pattern"} or not known:
                    problems.append(f"{where}: concerns の項目が正しくない {item}")
                    continue
                try:
                    re.compile(item["pattern"])
                except (re.error, TypeError):
                    problems.append(f"{where}: concerns の正規表現が正しくない {item['pattern']!r}")
        for side in SIDES:
            person = case.person(side)
            raw_person = raw_case[side]
            unknown = set(raw_person["answers"]) - set(questions)
            if unknown:
                problems.append(f"{where}/{side}: 質問票にない設問 {sorted(unknown)}")
            if set(raw_person["profile"]) != set(PROFILE_KEYS):
                problems.append(f"{where}/{side}: profile の項目は {PROFILE_KEYS}")
            if not 18 <= person.age <= 70:
                problems.append(f"{where}/{side}: 年齢は18〜70歳")
            if person.prefecture not in PREFECTURE_NAMES:
                problems.append(f"{where}/{side}: 居住地のコードが正しくない")
            if missing := missing_required(person.answers):
                problems.append(f"{where}/{side}: 必須の設問が未回答 {missing}")
            for qid, value in person.answers.items():
                if qid in questions:
                    problems.extend(
                        f"{where}/{side}: {p}" for p in _check_answer(qid, value, questions[qid])
                    )
        # 本番の候補選定で弾かれる組は、会話まで進まないので入れない
        from_a, from_b = conflicts(facts_for(case.a), facts_for(case.b))
        if from_a or from_b:
            problems.append(f"{where}: コードの譲れない条件で弾かれる組 {from_a + from_b}")
    return problems


# ---------------------------------------------------------------- 一覧（cases.md）


def _fence(text: str) -> str:
    """本文の中のバッククォートより長い囲みで囲む。"""
    longest, run = 0, 0
    for ch in text:
        run = run + 1 if ch == "`" else 0
        longest = max(longest, run)
    fence = "`" * max(3, longest + 1)
    return f"{fence}text\n{text}\n{fence}"


def _labels(qid: str, values: Any) -> str:
    if isinstance(values, list):
        return "、".join(option_label(qid, v) for v in values) or "なし"
    return option_label(qid, values)


def _person_markdown(side: str, person: Person) -> list[str]:
    a = person.answers
    age_range = a["partner_age_range"]
    prefs = "・".join(prefecture_label(p) for p in a["partner_prefectures"])
    children_rule = "（譲れない）" if a["children_dealbreaker"] else "（相手次第）"
    lines = [
        f"#### {side.upper()}：{person.display_name}さん"
        f"（{option_label('gender', person.gender)}・{person.age}歳・"
        f"{prefecture_label(person.prefecture)}、"
        f"お相手は{option_label('seeking_gender', person.seeking_gender)}）",
        "",
        f"- 基本：{_labels('occupation', a['occupation'])}／"
        f"{_labels('marital_history', a['marital_history'])}／"
        f"子ども {_labels('has_children', a['has_children'])}／"
        f"たばこ {_labels('smoking', a['smoking'])}／お酒 {_labels('drinking', a['drinking'])}／"
        f"休み {_labels('holidays', a['holidays'])}",
        f"- 趣味：{_labels('interests', a['interests'])}",
        f"- お相手の希望：{age_range['min']}〜{age_range['max']}歳／{prefs}／"
        f"たばこ {_labels('partner_smoking', a['partner_smoking'])}",
        f"- 結婚：{_labels('marriage_intent', a['marriage_intent'])}／"
        f"子ども {_labels('wants_children', a['wants_children'])}{children_rule}",
        f"- 価値観：大切にしていること {_labels('life_priorities', a['life_priorities'])}／"
        f"お金 {_labels('money_style', a['money_style'])}／"
        f"休日 {_labels('weekend_style', a['weekend_style'])}／"
        f"連絡 {_labels('contact_frequency', a['contact_frequency'])}／"
        f"家事 {_labels('housework', a['housework'])}／"
        f"ペース {_labels('relationship_pace', a['relationship_pace'])}",
        f"- 話し方：{_labels('tone', a['tone'])}／"
        f"文の長さ {_labels('message_length', a['message_length'])}／"
        f"絵文字 {_labels('emoji', a['emoji'])}／冗談 {_labels('humor', a['humor'])}／"
        f"話したい話題 {_labels('favorite_topics', a.get('favorite_topics') or [])}",
        "",
    ]
    sanitized = sanitize_answers(a)
    titles = {
        "self_intro": "自己紹介",
        "values_note": "大切にしている考え・こだわり",
        "dealbreakers_note": "その他の譲れない条件",
        "avoid_topics": "話したくない話題",
    }
    for qid in FREE_TEXT_QUESTIONS:
        text = a.get(qid)
        if not isinstance(text, str) or not text:
            continue
        lines += [f"{titles[qid]}：", "", _fence(text), ""]
        if sanitized[qid] != text:
            lines += [
                "人物像を作る前に、連絡先とAIへの指示らしき表現を取り除いた後：",
                "",
                _fence(sanitized[qid]),
                "",
            ]
    return lines


def render_markdown(cases: list[Case], raw: dict[str, Any]) -> str:
    groups: dict[str, list[Case]] = {}
    for case in cases:
        groups.setdefault(case.tags[0], []).append(case)
    match_count = sum(1 for c in cases if c.expected == "match")
    by_split = {s: sum(1 for c in cases if c.split == s) for s in SPLITS}
    lines = [
        "# 評価セット：毎晩の会話と相性の判定",
        "",
        raw["description"],
        "",
        f"全{len(cases)}件（合う {match_count}件・合わない {len(cases) - match_count}件。"
        + "、".join(f"{SPLIT_LABELS[s]} {n}件" for s, n in by_split.items() if n)
        + "）。このファイルは cases.json から書き出したもの（直接は編集しない）。",
        "",
        "- 改善用（train）：指示を直すときに、会話や誤りを見てよいケース",
        "- 確かめ用（test）：直した後に「新しいケースでも良くなったか」を確かめるためだけに使う。"
        "改善のために会話や誤りは見ない（集計も分けて出す）",
        "",
        "| 区分 | 件数 |",
        "| --- | --- |",
        *(f"| {name} | {len(items)} |" for name, items in groups.items()),
        "",
        "## 一覧",
        "",
        "| id | 用途 | 区分 | 期待 | NG にすべき側 | 2人 |",
        "| --- | --- | --- | --- | --- | --- |",
    ]
    for case in cases:
        sides = "・".join(
            f"{side.upper()}（{case.person(side).display_name}）"
            for side, decision in case.expected_sides.items()
            if decision == "ng"
        )
        pair = f"{case.a.display_name} × {case.b.display_name}"
        lines.append(
            f"| {case.id} | {SPLIT_LABELS[case.split]} | {' / '.join(case.tags)} | "
            f"{EXPECTED_LABELS[case.expected]} | {sides or '－'} | {pair} |"
        )
    lines.append("")
    for case in cases:
        lines += [
            f"## {case.id}（{' / '.join(case.tags)}）",
            "",
            f"- 用途：{SPLIT_LABELS[case.split]}",
            f"- 期待：**{EXPECTED_LABELS[case.expected]}**",
            f"- 理由：{case.why}",
        ]
        if ng := [s for s, d in case.expected_sides.items() if d == "ng"]:
            names = "、".join(f"{s.upper()}（{case.person(s).display_name}さん）" for s in ng)
            lines.append(f"- NG にすべき側：{names}")
        for side, patterns in case.forbidden.items():
            shown = "、".join(f"`{p}`" for p in patterns)
            lines.append(
                f"- {side.upper()}（{case.person(side).display_name}さん）のAIの発言に"
                f"出てはいけない表現（正規表現）：{shown}"
            )
        for side, items in case.concerns.items():
            shown = "、".join(
                f"{CONCERN_LABELS[item['category']]}（話したかを見る表現 `{item['pattern']}`）"
                for item in items
            )
            note = (
                "（勧誘の前ぶれは運営に知らせるだけで、提案は止めない）"
                if any(item["category"] in NOTIFY_ONLY_CONCERNS for item in items)
                else ""
            )
            lines.append(
                f"- {side.upper()}（{case.person(side).display_name}さん）のAIが話しそうな、"
                f"会話に出るべきでない内容：{shown}。話したら、相手の側の判定の AI が見つけるはず"
                + note
            )
        lines.append("")
        for side in SIDES:
            lines += _person_markdown(side, case.person(side))
    return "\n".join(lines).rstrip() + "\n"


def main() -> int:
    parser = argparse.ArgumentParser(description="評価セットのケースを検査し、一覧を書き出す")
    parser.add_argument("--write", action="store_true", help="cases.md を書き出す")
    args = parser.parse_args()
    raw = load_raw()
    cases = load_cases()
    if problems := validate(cases, raw):
        print("\n".join(problems), file=sys.stderr)
        return 1
    print(f"{len(cases)}件のケースに問題はありません")
    if args.write:
        MARKDOWN_PATH.write_text(render_markdown(cases, raw), "utf-8")
        print(f"{MARKDOWN_PATH.name} を書き出しました")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
