"""譲れない条件（hard_constraints）の突き合わせ。

候補選定（日次バッチ）と仮の会話エンジンの判定の両方で使う。設計書「候補選定のルール」：
  * 性別と希望する相手の性別が双方向で一致する
  * 年齢と地域が互いの希望範囲に入る
  * 譲れない条件（喫煙、子どもの希望など）が衝突しない
"""

from collections.abc import Mapping
from typing import Any


def _get(d: Mapping[str, Any], key: str) -> Any:
    return d.get(key) if isinstance(d, Mapping) else None


def one_way_conflicts(me: Mapping[str, Any], other: Mapping[str, Any]) -> list[str]:
    """me の譲れない条件から見た other との衝突（理由の文言）を返す。"""
    reasons: list[str] = []

    seeking = _get(me, "seeking_gender")
    if seeking and _get(other, "gender") and seeking != _get(other, "gender"):
        reasons.append("希望する相手の性別と合わない")

    age_range = _get(me, "age_range")
    other_age = _get(other, "age")
    if isinstance(age_range, Mapping) and isinstance(other_age, int):
        low, high = age_range.get("min"), age_range.get("max")
        if isinstance(low, int) and isinstance(high, int) and not (low <= other_age <= high):
            reasons.append("希望する年齢の範囲に入らない")

    prefectures = _get(me, "prefectures")
    other_pref = _get(other, "prefecture")
    if (
        isinstance(prefectures, list)
        and prefectures
        and other_pref
        and other_pref not in prefectures
    ):
        reasons.append("希望する居住地に入らない")

    if _get(me, "partner_smoking") == "non_smoker_only" and _get(other, "smoking") not in (
        None,
        "never",
    ):
        reasons.append("たばこを吸わない人が条件だが、相手は吸う")

    if _get(me, "children_dealbreaker") is True:
        mine, theirs = _get(me, "wants_children"), _get(other, "wants_children")
        if {mine, theirs} == {"yes", "no"}:
            reasons.append("子どもについての考えが合わない")

    return reasons


def conflicts(a: Mapping[str, Any], b: Mapping[str, Any]) -> tuple[list[str], list[str]]:
    """双方向の衝突。(a から見た衝突, b から見た衝突) を返す。"""
    return one_way_conflicts(a, b), one_way_conflicts(b, a)


def is_compatible(a: Mapping[str, Any], b: Mapping[str, Any]) -> bool:
    from_a, from_b = conflicts(a, b)
    return not from_a and not from_b
