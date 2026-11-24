"""譲れない条件（hard_constraints）の突き合わせ。

候補選定（日次バッチ）と、会話エンジン（仮の mock と Claude の simple）の
判定で使う。設計書「候補選定のルール」：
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


def verified_constraints(me: Mapping[str, Any], other: Mapping[str, Any]) -> set[str]:
    """me の譲れない条件のうち、プロフィールと質問票の回答で確かめられ、other が満たしているもの。

    one_way_conflicts と同じ規則で確かめる（たばこは「吸わない人がいいが、こだわらない」も含める）。
    相手の情報がなく確かめられない条件は含めない。
      age_range        相手の年齢が希望の範囲に入る
      prefectures      相手の居住地が希望に入る
      partner_smoking  吸わない人がいい（non_smoker_only か prefer_non_smoker）で、相手は吸わない
      children         子どもの考えが譲れない条件で、「欲しい」と「欲しくない」の組ではない
    """
    verified: set[str] = set()

    age_range = _get(me, "age_range")
    other_age = _get(other, "age")
    if isinstance(age_range, Mapping) and isinstance(other_age, int):
        low, high = age_range.get("min"), age_range.get("max")
        if isinstance(low, int) and isinstance(high, int) and low <= other_age <= high:
            verified.add("age_range")

    prefectures = _get(me, "prefectures")
    other_pref = _get(other, "prefecture")
    if isinstance(prefectures, list) and prefectures and other_pref in prefectures:
        verified.add("prefectures")

    if _get(me, "partner_smoking") in ("non_smoker_only", "prefer_non_smoker") and (
        _get(other, "smoking") == "never"
    ):
        verified.add("partner_smoking")

    if _get(me, "children_dealbreaker") is True:
        mine, theirs = _get(me, "wants_children"), _get(other, "wants_children")
        if mine and theirs and {mine, theirs} != {"yes", "no"}:
            verified.add("children")

    return verified


def conflicts(a: Mapping[str, Any], b: Mapping[str, Any]) -> tuple[list[str], list[str]]:
    """双方向の衝突。(a から見た衝突, b から見た衝突) を返す。"""
    return one_way_conflicts(a, b), one_way_conflicts(b, a)


def is_compatible(a: Mapping[str, Any], b: Mapping[str, Any]) -> bool:
    from_a, from_b = conflicts(a, b)
    return not from_a and not from_b
