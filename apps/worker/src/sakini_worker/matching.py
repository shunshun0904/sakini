"""候補ペアの選定（設計書「候補選定のルール」）。

  1. 性別と希望する相手の性別が双方向で一致する
  2. 年齢と地域が互いの希望範囲に入る
  3. 譲れない条件（喫煙、子どもの希望など）が衝突しない
  4. ブロック関係にある組と、過去に会話した組を除く
  5. 残った組を質問票の一致度で並べ、1人あたりK件まで選ぶ

DB を使わない純粋な関数にして、テストで確かめる。
"""

from __future__ import annotations

from collections.abc import Iterable, Mapping
from dataclasses import dataclass
from datetime import date
from typing import Any

from sakini_worker.compatibility import is_compatible
from sakini_worker.services import age_on


@dataclass(frozen=True)
class Candidate:
    user_id: str
    display_name: str
    gender: str
    seeking_gender: str
    birth_date: str
    prefecture: str
    plan: str
    persona_id: str
    persona_text: str
    hard_constraints: Mapping[str, Any]
    style: Mapping[str, Any]

    @classmethod
    def from_row(cls, row: Mapping[str, Any]) -> Candidate:
        return cls(
            user_id=row["user_id"],
            display_name=row.get("display_name") or "",
            gender=row["gender"],
            seeking_gender=row["seeking_gender"],
            birth_date=row["birth_date"],
            prefecture=row["prefecture"],
            plan=row.get("plan") or "free",
            persona_id=row["persona_id"],
            persona_text=row.get("persona_text") or "",
            hard_constraints=row.get("hard_constraints") or {},
            style=row.get("style") or {},
        )

    def facts(self, today: date) -> dict[str, Any]:
        """譲れない条件の判定に使う事実（プロフィールの値をペルソナより優先する）。"""
        facts = dict(self.hard_constraints)
        facts.update(
            {
                "gender": self.gender,
                "seeking_gender": self.seeking_gender,
                "age": age_on(self.birth_date, today),
                "prefecture": self.prefecture,
            }
        )
        return facts


def pair_key(a: str, b: str) -> tuple[str, str]:
    return (a, b) if a < b else (b, a)


def _set(values: Any) -> set[str]:
    return {v for v in values if isinstance(v, str)} if isinstance(values, list) else set()


def compatibility_score(a: Candidate, b: Candidate) -> float:
    """質問票の一致度（0〜1）。趣味・大切にしていること・暮らし方の考えの重なりを見る。"""
    interests_a, interests_b = _set(a.style.get("interests")), _set(b.style.get("interests"))
    union = interests_a | interests_b
    interest_score = len(interests_a & interests_b) / len(union) if union else 0.0

    values_a = a.style.get("values") if isinstance(a.style.get("values"), Mapping) else {}
    values_b = b.style.get("values") if isinstance(b.style.get("values"), Mapping) else {}
    priorities_a = _set(values_a.get("life_priorities"))
    priorities_b = _set(values_b.get("life_priorities"))
    priority_union = priorities_a | priorities_b
    priority_score = (
        len(priorities_a & priorities_b) / len(priority_union) if priority_union else 0.0
    )

    same_keys = [
        "marriage_intent",
        "contact_frequency",
        "weekend_style",
        "money_style",
        "housework",
    ]
    compared = [k for k in same_keys if values_a.get(k) and values_b.get(k)]
    same_score = (
        sum(1 for k in compared if values_a.get(k) == values_b.get(k)) / len(compared)
        if compared
        else 0.0
    )
    return round(0.4 * interest_score + 0.3 * priority_score + 0.3 * same_score, 4)


@dataclass(frozen=True)
class SelectedPair:
    a: Candidate
    b: Candidate
    score: float


def select_pairs(
    candidates: Iterable[Candidate],
    excluded: set[tuple[str, str]],
    remaining_quota: Mapping[str, int],
    today: date,
) -> list[SelectedPair]:
    """会話させるペアを選ぶ。一致度の高い順に、双方の枠が残っているペアを取る。"""
    pool = sorted(candidates, key=lambda c: c.user_id)
    facts = {c.user_id: c.facts(today) for c in pool}
    scored: list[SelectedPair] = []
    for i, a in enumerate(pool):
        for b in pool[i + 1 :]:
            if pair_key(a.user_id, b.user_id) in excluded:
                continue
            if not is_compatible(facts[a.user_id], facts[b.user_id]):
                continue
            scored.append(SelectedPair(a=a, b=b, score=compatibility_score(a, b)))

    scored.sort(key=lambda p: (-p.score, p.a.user_id, p.b.user_id))
    quota = {c.user_id: max(0, int(remaining_quota.get(c.user_id, 0))) for c in pool}
    selected: list[SelectedPair] = []
    for pair in scored:
        if quota[pair.a.user_id] > 0 and quota[pair.b.user_id] > 0:
            selected.append(pair)
            quota[pair.a.user_id] -= 1
            quota[pair.b.user_id] -= 1
    return selected
