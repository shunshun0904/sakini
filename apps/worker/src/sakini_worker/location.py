"""位置情報（おおよその場所）と、お相手の距離の条件（設計判断 118。docs/location.md）。

場所は、端末の中で約2km四方のマス（緯度 0.02 度 × 経度 0.025 度）に丸めた番号だけを持つ。
距離はマスの中心どうしの大圏距離（ハバーサインの式）で、packages/shared/src/location.ts と
DB の location_distance_km と同じ式にする。
"""

from __future__ import annotations

import math

LAT_STEP = 0.02
LNG_STEP = 0.025
EARTH_RADIUS_KM = 6371.0

Cell = tuple[int, int]


def cell_center(cell: Cell) -> tuple[float, float]:
    """マスの中心（緯度, 経度。度）。"""
    return ((cell[0] + 0.5) * LAT_STEP, (cell[1] + 0.5) * LNG_STEP)


def distance_km(a: Cell, b: Cell) -> float:
    """2つのマスの中心どうしの距離（km）。"""
    p_lat, p_lng = cell_center(a)
    q_lat, q_lng = cell_center(b)
    d_lat = math.radians(q_lat - p_lat)
    d_lng = math.radians(q_lng - p_lng)
    h = (
        math.sin(d_lat / 2) ** 2
        + math.cos(math.radians(p_lat)) * math.cos(math.radians(q_lat)) * math.sin(d_lng / 2) ** 2
    )
    return 2 * EARTH_RADIUS_KM * math.asin(min(1.0, math.sqrt(h)))


def within_max_distance(
    a_cell: Cell | None, a_max_km: int | None, b_cell: Cell | None, b_max_km: int | None
) -> bool:
    """2人が、互いの「○km以内」の条件に入るか。

    どちらかの場所が分からない（位置情報を使っていない）ときは、距離では外さない
    （その組は、今までどおり居住地の都道府県の条件で選ぶ）。条件のない人は、距離を問わない。
    """
    if a_cell is None or b_cell is None:
        return True
    limits = [km for km in (a_max_km, b_max_km) if km is not None]
    if not limits:
        return True
    return distance_km(a_cell, b_cell) <= min(limits)
