import pytest

from sakini_worker.compatibility import (
    conflicts,
    is_compatible,
    one_way_conflicts,
    verified_constraints,
)

ME = {
    "gender": "female",
    "seeking_gender": "male",
    "age": 30,
    "prefecture": "13",
    "age_range": {"min": 28, "max": 40},
    "prefectures": ["13", "14"],
    "smoking": "never",
    "partner_smoking": "non_smoker_only",
    "wants_children": "yes",
    "children_dealbreaker": True,
}

OTHER = {
    "gender": "male",
    "seeking_gender": "female",
    "age": 33,
    "prefecture": "14",
    "age_range": {"min": 25, "max": 35},
    "prefectures": ["13"],
    "smoking": "never",
    "partner_smoking": "any",
    "wants_children": "undecided",
    "children_dealbreaker": False,
}


def test_compatible_pair() -> None:
    assert is_compatible(ME, OTHER)


def test_gender_must_match_both_ways() -> None:
    other = {**OTHER, "seeking_gender": "male"}
    from_me, from_other = conflicts(ME, other)
    assert from_me == []
    assert "希望する相手の性別と合わない" in from_other


def test_age_and_area_ranges() -> None:
    other = {**OTHER, "age": 45, "prefecture": "11"}
    from_me, _ = conflicts(ME, other)
    assert "希望する年齢の範囲に入らない" in from_me
    assert "希望する居住地に入らない" in from_me


def test_smoking_dealbreaker() -> None:
    from_me, _ = conflicts(ME, {**OTHER, "smoking": "sometimes"})
    assert "たばこを吸わない人が条件だが、相手は吸う" in from_me


def test_children_dealbreaker_only_when_opposite() -> None:
    assert is_compatible(ME, {**OTHER, "wants_children": "undecided"})
    from_me, _ = conflicts(ME, {**OTHER, "wants_children": "no"})
    assert "子どもについての考えが合わない" in from_me


def test_verified_constraints_of_a_compatible_pair() -> None:
    assert verified_constraints(ME, OTHER) == {
        "age_range",
        "prefectures",
        "partner_smoking",
        "children",
    }
    # 相手には子どもの考えの条件がなく、たばこは「気にしない」なので、年齢と居住地だけ
    assert verified_constraints(OTHER, ME) == {"age_range", "prefectures"}


def test_a_satisfied_smoking_preference_counts_as_verified() -> None:
    me = {**ME, "partner_smoking": "prefer_non_smoker"}
    assert "partner_smoking" in verified_constraints(me, OTHER)
    assert "partner_smoking" not in verified_constraints(me, {**OTHER, "smoking": "sometimes"})


def test_constraints_without_the_other_side_facts_are_not_verified() -> None:
    unknown = {**OTHER, "age": None, "prefecture": None, "smoking": None, "wants_children": None}
    assert verified_constraints(ME, unknown) == set()


@pytest.mark.parametrize(
    ("other", "key"),
    [
        ({**OTHER, "age": 45}, "age_range"),
        ({**OTHER, "prefecture": "11"}, "prefectures"),
        ({**OTHER, "smoking": "often"}, "partner_smoking"),
        ({**OTHER, "wants_children": "no"}, "children"),
    ],
)
def test_a_conflicting_constraint_is_never_verified(other: dict, key: str) -> None:
    # 候補選定の規則（one_way_conflicts）で衝突する条件を、確かめ済みにしない
    assert one_way_conflicts(ME, other)
    assert key not in verified_constraints(ME, other)
