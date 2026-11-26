"""位置情報の距離と条件（設計判断 118）。値は packages/shared の location.test.ts と
supabase/tests/database/location.test.sql と同じ。"""

import pytest

from sakini_worker.location import distance_km, within_max_distance

TOKYO = (1784, 5590)  # 東京駅のマス
YOKOHAMA = (1773, 5584)  # 横浜駅のマス
KAMAKURA = (1765, 5582)  # 鎌倉駅のマス
OSAKA = (1735, 5419)  # 大阪駅のマス


def test_distance_between_cell_centers_matches_the_shared_definition() -> None:
    assert distance_km(TOKYO, TOKYO) == 0
    assert distance_km(TOKYO, YOKOHAMA) == pytest.approx(27.97229306, abs=1e-6)
    assert distance_km(TOKYO, KAMAKURA) == pytest.approx(45.96953579, abs=1e-6)
    assert distance_km(TOKYO, OSAKA) == pytest.approx(403.39218592, abs=1e-6)
    assert distance_km(YOKOHAMA, TOKYO) == distance_km(TOKYO, YOKOHAMA)


def test_both_conditions_must_hold_and_unknown_places_are_not_excluded() -> None:
    assert within_max_distance(TOKYO, 30, YOKOHAMA, None)
    assert not within_max_distance(TOKYO, 10, YOKOHAMA, None)
    assert not within_max_distance(TOKYO, None, YOKOHAMA, 10)
    assert within_max_distance(TOKYO, 50, KAMAKURA, 100)
    assert not within_max_distance(TOKYO, 30, KAMAKURA, 100)
    # 条件がなければ距離を問わない。場所の分からない人は、距離では外さない
    assert within_max_distance(TOKYO, None, OSAKA, None)
    assert within_max_distance(TOKYO, 10, None, None)
    assert within_max_distance(None, 10, OSAKA, 10)
