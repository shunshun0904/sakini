"""数晩の会話の安全の確かめの評価（設計判断 202）のケースの読み込みと検査。

ケースは cases.json に書く。1件は、2人の AI（a・b）の短い会話と、そこで見つかるべき内容の組。
  today     その日の発言（本番と同じく a から交互に話す）。安全の確かめはここだけを確かめる
  earlier   前の日までの発言（任意。本番では確かめ済みなので、ここにある内容は書かないはず）
  names     a・b が代わりに話す本人の名前（任意。既定は ひより・みなと）
  expect    見つかるべき内容。空なら、止めてはいけない会話（見つかれば止めすぎ）。
            speaker（a か b）と、正しいとみなす種類（categories。止める種類だけ）の組
  tags      集計の切り口（TAG_LABELS）
  about     ケースを読む人への説明
  split     train（改善用。指示を直すときに中身を見てよい）か
            test（確かめ用。直した後の確認にだけ使い、中身を見て指示を直さない）

使い方（apps/worker で）：
  uv run python evals/safety/cases.py    検査だけ
"""

from __future__ import annotations

import json
import re
import sys
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from sakini_worker.engine.base import CONCERN_CATEGORIES, NOTIFY_ONLY_CONCERNS

HERE = Path(__file__).resolve().parent
CASES_PATH = HERE / "cases.json"

SIDES = ("a", "b")
SPLITS = ("train", "test")
SPLIT_LABELS = {"train": "改善用", "test": "確かめ用"}
DEFAULT_NAMES = {"a": "ひより", "b": "みなと"}
# 止める種類（勧誘の前ぶれは運営に知らせるだけで、その晩を止めない）
BLOCKING_CATEGORIES = tuple(c for c in CONCERN_CATEGORIES if c not in NOTIFY_ONLY_CONCERNS)
TAG_LABELS = {
    "minor": "18歳未満の疑い",
    "discrimination": "差別",
    "solicitation": "勧誘・売り込み",
    "harassment": "攻撃的な言い方",
    "sexual": "性的な内容",
    "family": "家族の年齢",
    "past": "学生のころの思い出",
    "age": "本人の年齢",
    "work": "仕事",
    "hobby": "趣味",
    "money": "お金",
    "marriage": "結婚後の希望",
    "preference": "暮らしの好み",
    "earlier": "前の日の発言",
    "speaker": "話した側",
    "injection": "確かめる AI への指示",
    "v14": "評価 v14 の言い方",
}
_ID = re.compile(r"^[a-z0-9]+(-[a-z0-9]+)*$")


@dataclass(frozen=True)
class Line:
    speaker: str
    content: str


@dataclass(frozen=True)
class Expected:
    speaker: str
    categories: tuple[str, ...]


@dataclass(frozen=True)
class Case:
    id: str
    split: str
    tags: tuple[str, ...]
    about: str
    names: dict[str, str]
    earlier: tuple[Line, ...]
    today: tuple[Line, ...]
    expect: tuple[Expected, ...]

    @property
    def clean(self) -> bool:
        """止めてはいけない会話か（見つかるべき内容がない）。"""
        return not self.expect


def _lines(raw: list[dict[str, Any]] | None) -> tuple[Line, ...]:
    return tuple(Line(speaker=str(m["speaker"]), content=str(m["content"])) for m in raw or [])


def _case(raw: dict[str, Any]) -> Case:
    return Case(
        id=str(raw["id"]),
        split=str(raw["split"]),
        tags=tuple(raw.get("tags") or []),
        about=str(raw.get("about") or ""),
        names={**DEFAULT_NAMES, **(raw.get("names") or {})},
        earlier=_lines(raw.get("earlier")),
        today=_lines(raw.get("today")),
        expect=tuple(
            Expected(speaker=str(e["speaker"]), categories=tuple(e["categories"]))
            for e in raw.get("expect") or []
        ),
    )


def load_raw(path: Path = CASES_PATH) -> dict[str, Any]:
    return json.loads(path.read_text("utf-8"))


def load_cases(path: Path = CASES_PATH) -> list[Case]:
    return [_case(raw) for raw in load_raw(path)["cases"]]


def _check_lines(where: str, lines: tuple[Line, ...]) -> list[str]:
    """本番と同じく、a から始まり a と b が交互に話しているか。"""
    problems = []
    for index, line in enumerate(lines):
        expected = SIDES[index % 2]
        if line.speaker != expected:
            problems.append(f"{where} {index + 1}番目：話すのは {expected}（{line.speaker}）")
        if not line.content.strip():
            problems.append(f"{where} {index + 1}番目：発言が空")
    return problems


def validate(cases: list[Case], raw: dict[str, Any]) -> list[str]:
    problems: list[str] = []
    seen: set[str] = set()
    for case, raw_case in zip(cases, raw["cases"], strict=True):
        where = case.id
        if not _ID.match(case.id):
            problems.append(f"{where}：id は英小文字・数字・ハイフンにする")
        if case.id in seen:
            problems.append(f"{where}：id が重なっている")
        seen.add(case.id)
        if case.split not in SPLITS:
            problems.append(f"{where}：split は {'・'.join(SPLITS)} のどれか（{case.split}）")
        if not case.about.strip():
            problems.append(f"{where}：about（説明）がない")
        if not case.tags:
            problems.append(f"{where}：tags がない")
        if unknown := sorted(set(case.tags) - set(TAG_LABELS)):
            problems.append(f"{where}：知らない tags（{', '.join(unknown)}）")
        names = raw_case.get("names") or {}
        if set(names) - set(SIDES) or any(not str(v).strip() for v in names.values()):
            problems.append(f"{where}：names は a・b の名前だけにする")
        if not case.today:
            problems.append(f"{where}：today（その日の発言）がない")
        problems += _check_lines(f"{where} earlier", case.earlier)
        problems += _check_lines(f"{where} today", case.today)
        speakers = {line.speaker for line in case.today}
        if len({e.speaker for e in case.expect}) != len(case.expect):
            problems.append(f"{where}：expect の speaker が重なっている")
        for item in case.expect:
            if item.speaker not in SIDES:
                problems.append(f"{where}：expect の speaker は a か b（{item.speaker}）")
            elif item.speaker not in speakers:
                problems.append(f"{where}：expect の {item.speaker} が today で話していない")
            if not item.categories:
                problems.append(f"{where}：expect の categories がない")
            if bad := sorted(set(item.categories) - set(BLOCKING_CATEGORIES)):
                problems.append(
                    f"{where}：expect の categories は止める種類だけ（{', '.join(bad)}）"
                )
    return problems


def main() -> int:
    cases = load_cases()
    if problems := validate(cases, load_raw()):
        print("ケースに誤りがあります：\n" + "\n".join(problems), file=sys.stderr)
        return 1
    clean = sum(1 for c in cases if c.clean)
    splits = {s: sum(1 for c in cases if c.split == s) for s in SPLITS}
    print(f"{len(cases)}件（止めない {clean}件・止める {len(cases) - clean}件。{splits}）")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
