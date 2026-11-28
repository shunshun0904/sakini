"""譲れない条件（hard_constraints）の突き合わせ。

候補選定（日次バッチ）と、会話エンジン（仮の mock と Claude の simple）の
判定で使う。設計書「候補選定のルール」：
  * 性別と希望する相手の性別が双方向で一致する
  * 年齢が互いの希望範囲に入る
  * 譲れない条件（喫煙、子どもの希望など）が衝突しない
居住地（お相手の居住地の希望）は、候補から外す条件にしない。近い人を優先する並び順と、
AI に伝える希望にだけ使う（area_preferred。設計判断 146）
"""

from collections.abc import Mapping
from typing import Any

_EMPTY: Mapping[str, Any] = {}


def _mapping(d: Any) -> Mapping[str, Any]:
    # 辞書でないものは、何も書かれていないものとして扱う。日次バッチでは組の数だけ呼ぶので、
    # 項目ごとではなく、はじめに1回だけ確かめる（負荷試験で、この確かめが時間の半分を占めた）
    return d if isinstance(d, Mapping) else _EMPTY


def area_preferred(me: Mapping[str, Any], other: Mapping[str, Any]) -> bool:
    """other の居住地が、me の「お相手の居住地」の希望に入るか（設計判断 146）。

    希望がない・居住地が分からないときは入るとみなす。候補から外すことには使わない
    """
    me, other = _mapping(me), _mapping(other)
    prefectures = me.get("prefectures")
    other_pref = other.get("prefecture")
    if not isinstance(prefectures, list) or not prefectures or not other_pref:
        return True
    return other_pref in prefectures


def one_way_conflicts(me: Mapping[str, Any], other: Mapping[str, Any]) -> list[str]:
    """me の譲れない条件から見た other との衝突（理由の文言）を返す。

    居住地は衝突にしない（設計判断 146）
    """
    me, other = _mapping(me), _mapping(other)
    reasons: list[str] = []

    seeking = me.get("seeking_gender")
    if seeking and other.get("gender") and seeking != other.get("gender"):
        reasons.append("希望する相手の性別と合わない")

    age_range = me.get("age_range")
    other_age = other.get("age")
    if isinstance(age_range, Mapping) and isinstance(other_age, int):
        low, high = age_range.get("min"), age_range.get("max")
        if isinstance(low, int) and isinstance(high, int) and not (low <= other_age <= high):
            reasons.append("希望する年齢の範囲に入らない")

    if me.get("partner_smoking") == "non_smoker_only" and other.get("smoking") not in (
        None,
        "never",
    ):
        reasons.append("たばこを吸わない人が条件だが、相手は吸う")

    if me.get("children_dealbreaker") is True:
        mine, theirs = me.get("wants_children"), other.get("wants_children")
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
    me, other = _mapping(me), _mapping(other)
    verified: set[str] = set()

    age_range = me.get("age_range")
    other_age = other.get("age")
    if isinstance(age_range, Mapping) and isinstance(other_age, int):
        low, high = age_range.get("min"), age_range.get("max")
        if isinstance(low, int) and isinstance(high, int) and low <= other_age <= high:
            verified.add("age_range")

    prefectures = me.get("prefectures")
    other_pref = other.get("prefecture")
    if isinstance(prefectures, list) and prefectures and other_pref in prefectures:
        verified.add("prefectures")

    if me.get("partner_smoking") in ("non_smoker_only", "prefer_non_smoker") and (
        other.get("smoking") == "never"
    ):
        verified.add("partner_smoking")

    if me.get("children_dealbreaker") is True:
        mine, theirs = me.get("wants_children"), other.get("wants_children")
        if mine and theirs and {mine, theirs} != {"yes", "no"}:
            verified.add("children")

    return verified


def conflicts(a: Mapping[str, Any], b: Mapping[str, Any]) -> tuple[list[str], list[str]]:
    """双方向の衝突。(a から見た衝突, b から見た衝突) を返す。"""
    return one_way_conflicts(a, b), one_way_conflicts(b, a)


def is_compatible(a: Mapping[str, Any], b: Mapping[str, Any]) -> bool:
    from_a, from_b = conflicts(a, b)
    return not from_a and not from_b
