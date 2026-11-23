"""候補ペアの選定（設計書「候補選定のルール」）。"""

from datetime import date

from sakini_worker.matching import Candidate, compatibility_score, pair_key, select_pairs

from .fakes import candidate_row

TODAY = date(2026, 11, 24)


def woman(user_id: str, **overrides) -> Candidate:
    return Candidate.from_row(candidate_row(user_id, **overrides))


def man(user_id: str, **overrides) -> Candidate:
    overrides.setdefault("gender", "male")
    overrides.setdefault("seeking_gender", "female")
    overrides.setdefault("birth_date", "1992-06-10")
    return Candidate.from_row(candidate_row(user_id, **overrides))


def ids(pairs) -> set[tuple[str, str]]:
    return {pair_key(p.a.user_id, p.b.user_id) for p in pairs}


def quota(*candidates: Candidate, k: int = 3) -> dict[str, int]:
    return {c.user_id: k for c in candidates}


def test_pairs_need_mutual_gender_preferences() -> None:
    a, a2, b = woman("a"), woman("a2"), man("b")
    pairs = select_pairs([a, a2, b], set(), quota(a, a2, b), TODAY)
    assert ids(pairs) == {("a", "b"), ("a2", "b")}


def test_hard_constraints_must_not_conflict_either_way() -> None:
    a = woman("a", hard_constraints={"partner_smoking": "non_smoker_only"})
    smoker = man("smoker", hard_constraints={"smoking": "often"})
    too_old = man("old", birth_date="1970-01-01")
    far = man("far", prefecture="27")
    wants_none = man(
        "nokids", hard_constraints={"wants_children": "no", "children_dealbreaker": True}
    )
    ok = man("ok")
    everyone = [a, smoker, too_old, far, wants_none, ok]
    pairs = select_pairs(everyone, set(), quota(*everyone), TODAY)
    assert ids(pairs) == {("a", "ok")}


def test_blocked_and_past_pairs_are_excluded() -> None:
    a, b, c = woman("a"), man("b"), man("c")
    pairs = select_pairs([a, b, c], {pair_key("b", "a")}, quota(a, b, c), TODAY)
    assert ids(pairs) == {("a", "c")}


def test_each_person_gets_at_most_their_remaining_quota() -> None:
    b = man("b")
    women = [woman(f"a{i}") for i in range(5)]
    pairs = select_pairs([b, *women], set(), quota(b, *women), TODAY)
    assert len(pairs) == 3
    assert all("b" in (p.a.user_id, p.b.user_id) for p in pairs)

    already_today = {**quota(b, *women), "b": 1}
    assert len(select_pairs([b, *women], set(), already_today, TODAY)) == 1
    assert select_pairs([b, *women], set(), {**quota(*women), "b": 0}, TODAY) == []


def test_higher_compatibility_is_chosen_first() -> None:
    b = man("b", style={"interests": ["movies", "music", "reading"]})
    close = woman("close", style={"interests": ["movies", "music", "reading"]})
    distant = woman("distant", style={"interests": ["outdoor"]})
    pairs = select_pairs([b, close, distant], set(), {"b": 1, "close": 3, "distant": 3}, TODAY)
    assert ids(pairs) == {("b", "close")}
    assert compatibility_score(b, close) > compatibility_score(b, distant)


def test_selection_is_deterministic() -> None:
    people = [woman("a1"), woman("a2"), man("b1"), man("b2")]
    first = select_pairs(people, set(), quota(*people, k=1), TODAY)
    second = select_pairs(list(reversed(people)), set(), quota(*people, k=1), TODAY)
    assert ids(first) == ids(second)
    assert len(first) == 2
