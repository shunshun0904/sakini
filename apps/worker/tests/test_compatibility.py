from sakini_worker.compatibility import conflicts, is_compatible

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
