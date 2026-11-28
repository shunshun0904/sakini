"""候補ペアの選定（設計書「候補選定のルール」）。"""

import random
from datetime import date
from typing import Any

from sakini_worker.compatibility import area_preferred, is_compatible
from sakini_worker.matching import (
    NEAR_BONUS,
    Candidate,
    compatibility_score,
    pair_key,
    rank_partners,
    select_pairs,
)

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
    wants_none = man(
        "nokids", hard_constraints={"wants_children": "no", "children_dealbreaker": True}
    )
    ok = man("ok")
    everyone = [a, smoker, too_old, wants_none, ok]
    pairs = select_pairs(everyone, set(), quota(*everyone), TODAY)
    assert ids(pairs) == {("a", "ok")}


def test_people_living_outside_the_wished_area_are_still_paired() -> None:
    # 居住地は候補から外す条件にしない（設計判断 146）。a の希望は東京都・神奈川県で、far は大阪府
    a = woman("a")
    far = man("far", prefecture="27")
    pairs = select_pairs([a, far], set(), quota(a, far), TODAY)
    assert ids(pairs) == {("a", "far")}


def test_near_people_come_first_when_they_fit_about_as_well() -> None:
    # 一致度が同じなら、互いの居住地の希望に入る組を先にする（設計判断 146）
    a = woman("a")
    far = man("a-far", prefecture="27")  # user_id の順なら先だが、遠い
    near = man("near")
    pairs = select_pairs([a, far, near], set(), {"a": 1, "a-far": 1, "near": 1}, TODAY)
    assert ids(pairs) == {("a", "near")}
    # 一致度の差が上乗せより大きければ、遠くても一致度の高い組を先にする
    hobby = man("near-games", style={"interests": ["games"]})  # 趣味が違う（一致度 0.6）
    pairs = select_pairs([a, far, hobby], set(), {"a": 1, "a-far": 1, "near-games": 1}, TODAY)
    assert ids(pairs) == {("a", "a-far")}


def test_people_using_location_are_not_excluded_by_distance_but_near_ones_come_first() -> None:
    # 東京駅のマスで「30km以内」の a（設計判断 118・146）
    a = woman("a", cell_lat=1784, cell_lng=5590, max_distance_km=30)
    near = man("near", cell_lat=1773, cell_lng=5584)  # 横浜駅のマス（約28km）
    far = man("far", prefecture="14", cell_lat=1765, cell_lng=5582)  # 鎌倉駅のマス（約46km）
    unknown = man("unknown")  # 位置情報を使っていない人は、距離では遠いとみなさない
    # 相手の希望（10km以内）の外
    picky = man("picky", cell_lat=1773, cell_lng=5584, max_distance_km=10)
    everyone = [a, near, far, unknown, picky]
    # 枠が2つなら、互いの距離の希望に入る2人を先にする
    pairs = select_pairs(everyone, set(), {**quota(*everyone), "a": 2}, TODAY)
    assert ids(pairs) == {("a", "near"), ("a", "unknown")}
    # 枠があれば、距離の希望の外の人も外さない
    pairs = select_pairs(everyone, set(), {**quota(*everyone), "a": 4}, TODAY)
    assert ids(pairs) == {("a", "near"), ("a", "unknown"), ("a", "far"), ("a", "picky")}


def test_distance_does_not_matter_without_a_condition() -> None:
    a = woman("a", cell_lat=1784, cell_lng=5590)
    # 場所が遠くても、どちらにも条件がなければ外さない
    osaka = man("osaka", cell_lat=1735, cell_lng=5419)
    pairs = select_pairs([a, osaka], set(), quota(a, osaka), TODAY)
    assert ids(pairs) == {("a", "osaka")}


def test_location_fields_are_read_only_when_they_are_whole_numbers() -> None:
    assert woman("a", cell_lat=1784, cell_lng=5590, max_distance_km=50).location == (1784, 5590)
    assert woman("b", cell_lat=1784, cell_lng=None).location is None
    assert woman("c", cell_lat=True, cell_lng=5590).location is None
    assert woman("d", max_distance_km="30").max_distance_km is None
    # 会話の AI に渡す事実（facts）には、場所を入れない
    facts = woman("e", cell_lat=1784, cell_lng=5590, max_distance_km=30).facts(TODAY)
    assert not {"cell_lat", "cell_lng", "location", "max_distance_km"} & set(facts)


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


# ------------------------------------------------ 速くした選定が、すべての組を調べたときと同じか


def _score_as_before(a: Candidate, b: Candidate) -> float:
    """以前の compatibility_score（組ごとに集合を作る）。"""

    def as_set(values: Any) -> set[str]:
        return {v for v in values if isinstance(v, str)} if isinstance(values, list) else set()

    interests_a, interests_b = as_set(a.style.get("interests")), as_set(b.style.get("interests"))
    union = interests_a | interests_b
    interest_score = len(interests_a & interests_b) / len(union) if union else 0.0
    values_a = a.style.get("values") if isinstance(a.style.get("values"), dict) else {}
    values_b = b.style.get("values") if isinstance(b.style.get("values"), dict) else {}
    priorities_a = as_set(values_a.get("life_priorities"))
    priorities_b = as_set(values_b.get("life_priorities"))
    priority_union = priorities_a | priorities_b
    priority_score = (
        len(priorities_a & priorities_b) / len(priority_union) if priority_union else 0.0
    )
    keys = ["marriage_intent", "contact_frequency", "weekend_style", "money_style", "housework"]
    compared = [k for k in keys if values_a.get(k) and values_b.get(k)]
    same_score = (
        sum(1 for k in compared if values_a.get(k) == values_b.get(k)) / len(compared)
        if compared
        else 0.0
    )
    return round(0.4 * interest_score + 0.3 * priority_score + 0.3 * same_score, 4)


def _select_by_checking_every_pair(
    candidates: list[Candidate],
    excluded: set[tuple[str, str]],
    remaining_quota: dict[str, int],
    today: date,
) -> list[tuple[str, str, float]]:
    """以前の select_pairs（すべての組を調べる）。結果を比べるためだけに残す。

    居住地と距離では外さず、互いの希望に入る組に NEAR_BONUS を足して並べる（設計判断 146）
    """
    pool = sorted(candidates, key=lambda c: c.user_id)
    facts = {c.user_id: c.facts(today) for c in pool}
    scored: list[tuple[float, float, Candidate, Candidate]] = []
    for i, a in enumerate(pool):
        for b in pool[i + 1 :]:
            if pair_key(a.user_id, b.user_id) in excluded:
                continue
            fa, fb = facts[a.user_id], facts[b.user_id]
            if not is_compatible(fa, fb):
                continue
            near = area_preferred(fa, fb) and area_preferred(fb, fa) and a.within_distance(b)
            score = _score_as_before(a, b)
            scored.append((round(score + (NEAR_BONUS if near else 0.0), 4), score, a, b))
    scored.sort(key=lambda p: (-p[0], p[2].user_id, p[3].user_id))
    quota = {c.user_id: max(0, int(remaining_quota.get(c.user_id, 0))) for c in pool}
    selected: list[tuple[str, str, float]] = []
    for _, score, a, b in scored:
        if quota[a.user_id] > 0 and quota[b.user_id] > 0:
            selected.append((a.user_id, b.user_id, score))
            quota[a.user_id] -= 1
            quota[b.user_id] -= 1
    return selected


def _random_candidate(rnd: random.Random, n: int) -> Candidate:
    genders = ["female", "male", "other", None]
    places = ["13", "14", "11", "27", None]
    hard: dict[str, Any] = {
        "smoking": rnd.choice(["never", "sometimes", None]),
        "partner_smoking": rnd.choice(["any", "non_smoker_only", "prefer_non_smoker"]),
        "wants_children": rnd.choice(["yes", "no", "undecided", None]),
        "children_dealbreaker": rnd.random() < 0.3,
    }
    if rnd.random() < 0.8:
        low = rnd.randint(18, 40)
        hard["age_range"] = {"min": low, "max": low + rnd.randint(0, 20)}
    if rnd.random() < 0.7:
        hard["prefectures"] = rnd.sample(["13", "14", "11", "27", "01"], rnd.randint(0, 3))
    interests = ["travel", "gourmet", "movies", "music", "sports", "reading"]
    location: dict[str, Any] = {}
    if rnd.random() < 0.6:
        # 位置情報を使う人：東京駅のまわり（おおよそ 0〜100km）のマスと、距離の条件（設計判断 118）
        location = {
            "cell_lat": 1784 + rnd.randint(-25, 25),
            "cell_lng": 5590 + rnd.randint(-25, 25),
            "max_distance_km": rnd.choice([10, 30, 50, 100, None]),
        }
    return Candidate.from_row(
        {
            **candidate_row(f"u{n:03d}"),
            **location,
            "gender": rnd.choice(genders),
            "seeking_gender": rnd.choice(genders),
            "birth_date": f"{rnd.randint(1970, 2006)}-0{rnd.randint(1, 9)}-15",
            "prefecture": rnd.choice(places),
            "hard_constraints": hard,
            "style": {
                "interests": rnd.sample(interests, rnd.randint(0, 3)),
                "values": {
                    "life_priorities": rnd.sample(["family", "work", "hobby"], rnd.randint(0, 2)),
                    "marriage_intent": rnd.choice(["within_1_year", "within_3_years", None]),
                    "contact_frequency": rnd.choice(["daily", "weekly", ""]),
                    "weekend_style": rnd.choice(["indoor", "outdoor", None]),
                    "money_style": rnd.choice(["save", "spend"]),
                    "housework": rnd.choice(["share", "flexible", None]),
                },
            },
        }
    )


def test_faster_selection_picks_the_same_pairs_as_checking_every_pair() -> None:
    rnd = random.Random(20261125)
    for _ in range(40):
        people = [_random_candidate(rnd, n) for n in range(rnd.randint(2, 70))]
        excluded = {
            pair_key(a.user_id, b.user_id)
            for a, b in (rnd.sample(people, 2) for _ in range(rnd.randint(0, 15)))
        }
        remaining = {c.user_id: rnd.randint(0, 4) for c in people}
        got = [
            (p.a.user_id, p.b.user_id, p.score)
            for p in select_pairs(people, excluded, remaining, TODAY)
        ]
        assert got == _select_by_checking_every_pair(people, excluded, remaining, TODAY)


# ------------------------------------------------------------------ さがす（設計判断 122）


def test_discover_lists_rank_partners_by_compatibility_and_ignore_distance() -> None:
    # a は東京駅のマスで「10km以内」。far は大阪駅のマスでも、さがすの一覧には入る
    # （距離の条件は使わない）
    a = woman("a", cell_lat=1784, cell_lng=5590, max_distance_km=10)
    a2 = woman("a2")
    b = man("b")  # a と趣味も考えも同じ（一致度 1.0）
    c = man("c", style={"interests": ["games"]})  # 趣味が違う（一致度 0.6）
    far = man("far", cell_lat=1735, cell_lng=5419)  # 一致度 1.0
    old = man("old", birth_date="1970-01-01")  # 希望する年齢（20〜50歳）の外
    lists = rank_partners([a, a2, b, c, far, old], {("a2", "b")}, TODAY, limit=10)

    assert lists["a"] == ["b", "far", "c"]  # 一致度の高い順、同じなら user_id の順
    assert lists["a2"] == ["far", "c"]  # 除く組（ブロック・会話済み）は入らない
    assert lists["b"] == ["a"]
    assert lists["old"] == []  # 合う人がいない人も、空の一覧として入る
    assert set(lists) == {"a", "a2", "b", "c", "far", "old"}


def test_discover_lists_keep_only_the_best_partners() -> None:
    a, b, c, d = woman("a"), man("b"), man("c", style={"interests": ["games"]}), man("d")
    assert rank_partners([a, b, c, d], set(), TODAY, limit=2)["a"] == ["b", "d"]
    assert rank_partners([a, b, c, d], set(), TODAY, limit=0) == {}


def _rank_by_checking_every_pair(
    people: list[Candidate], excluded: set[tuple[str, str]], today: date, limit: int
) -> dict[str, list[str]]:
    facts = {c.user_id: c.facts(today) for c in people}
    ranked: dict[str, list[tuple[float, str]]] = {c.user_id: [] for c in people}
    for i, x in enumerate(people):
        for y in people[i + 1 :]:
            if pair_key(x.user_id, y.user_id) in excluded:
                continue
            fx, fy = facts[x.user_id], facts[y.user_id]
            if not is_compatible(fx, fy):
                continue
            # さがすは居住地だけで近さを見る（距離は使わない。設計判断 146）
            near = area_preferred(fx, fy) and area_preferred(fy, fx)
            score = round(compatibility_score(x, y) + (NEAR_BONUS if near else 0.0), 4)
            ranked[x.user_id].append((-score, y.user_id))
            ranked[y.user_id].append((-score, x.user_id))
    return {user: [other for _, other in sorted(rows)[:limit]] for user, rows in ranked.items()}


def test_discover_lists_are_the_same_as_checking_every_pair() -> None:
    rnd = random.Random(20261126)
    for _ in range(40):
        people = [_random_candidate(rnd, n) for n in range(rnd.randint(2, 70))]
        excluded = {
            pair_key(a.user_id, b.user_id)
            for a, b in (rnd.sample(people, 2) for _ in range(rnd.randint(0, 15)))
        }
        limit = rnd.randint(1, 8)
        assert rank_partners(people, excluded, TODAY, limit) == _rank_by_checking_every_pair(
            people, excluded, TODAY, limit
        )
