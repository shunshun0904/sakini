"""候補ペアの選定（設計書「候補選定のルール」）。

  1. 性別と希望する相手の性別が双方向で一致する
  2. 年齢と地域が互いの希望範囲に入る（位置情報を使う2人は「○km以内」の条件にも入る。設計判断 118）
  3. 譲れない条件（喫煙、子どもの希望など）が衝突しない
  4. ブロック関係にある組と、過去に会話した組を除く
  5. 残った組を質問票の一致度で並べ、1人あたりK件まで選ぶ

さがす（設計判断 122）の一覧の候補も、同じ条件（距離の条件だけは使わない）で選ぶ（rank_partners）。
DB を使わない純粋な関数にして、テストで確かめる。
"""

from __future__ import annotations

import heapq
from collections.abc import Iterable, Iterator, Mapping
from dataclasses import dataclass
from datetime import date
from typing import Any

from sakini_worker.compatibility import is_compatible
from sakini_worker.location import Cell, within_max_distance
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
    # 位置情報（使っている人だけ）：約2km四方のマスの番号と、お相手の距離の条件
    # （km。なければ問わない）。会話の AI には渡さない（facts に入れない）
    location: Cell | None = None
    max_distance_km: int | None = None
    # 返事をしていないAIマッチング（期限内の返事待ち）の数。
    # 上限に達したら、毎晩の会話を作らない（設計判断 124）
    pending_proposals: int = 0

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
            location=_cell(row.get("cell_lat"), row.get("cell_lng")),
            max_distance_km=_int_or_none(row.get("max_distance_km")),
            pending_proposals=int(row.get("pending_proposals") or 0),
        )

    def within_distance(self, other: Candidate) -> bool:
        """互いの距離の条件に入るか（どちらかの場所が分からなければ、距離では外さない）。"""
        return within_max_distance(
            self.location, self.max_distance_km, other.location, other.max_distance_km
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


def _int_or_none(value: Any) -> int | None:
    return value if isinstance(value, int) and not isinstance(value, bool) else None


def _cell(lat: Any, lng: Any) -> Cell | None:
    lat_i, lng_i = _int_or_none(lat), _int_or_none(lng)
    return (lat_i, lng_i) if lat_i is not None and lng_i is not None else None


def pair_key(a: str, b: str) -> tuple[str, str]:
    return (a, b) if a < b else (b, a)


def _set(values: Any) -> set[str]:
    return {v for v in values if isinstance(v, str)} if isinstance(values, list) else set()


_SAME_KEYS = ("marriage_intent", "contact_frequency", "weekend_style", "money_style", "housework")

# 一致度に使う、1人分の値（趣味・大切にしていること・暮らし方の考え）。組ごとに作り直さない
_Features = tuple[frozenset[str], frozenset[str], tuple[Any, ...]]


def _features(c: Candidate) -> _Features:
    values = c.style.get("values") if isinstance(c.style.get("values"), Mapping) else {}
    return (
        frozenset(_set(c.style.get("interests"))),
        frozenset(_set(values.get("life_priorities"))),
        tuple(values.get(k) or None for k in _SAME_KEYS),
    )


def _overlap(x: frozenset[str], y: frozenset[str]) -> float:
    shared = len(x & y)
    union = len(x) + len(y) - shared
    return shared / union if union else 0.0


def _score(fa: _Features, fb: _Features) -> float:
    compared = [(va, vb) for va, vb in zip(fa[2], fb[2], strict=True) if va and vb]
    same_score = sum(1 for va, vb in compared if va == vb) / len(compared) if compared else 0.0
    return round(0.4 * _overlap(fa[0], fb[0]) + 0.3 * _overlap(fa[1], fb[1]) + 0.3 * same_score, 4)


def compatibility_score(a: Candidate, b: Candidate) -> float:
    """質問票の一致度（0〜1）。趣味・大切にしていること・暮らし方の考えの重なりを見る。

    趣味と大切にしていることは重なりの割合、暮らし方の考え（結婚の時期・連絡の頻度・週末の過ごし方・
    お金の使い方・家事）は、2人とも答えた項目のうち同じ答えの割合。0.4・0.3・0.3 の重みで足す。
    """
    return _score(_features(a), _features(b))


@dataclass(frozen=True)
class SelectedPair:
    a: Candidate
    b: Candidate
    score: float


def _compatible_pairs(
    people: list[Candidate],
    facts: list[dict[str, Any]],
    features: list[_Features],
    excluded: set[tuple[str, str]],
    use_distance: bool,
) -> Iterator[tuple[int, int, int]]:
    """互いの条件に合う組（番号の小さい方, 大きい方, 並びの値）を返す。people は user_id の順。

    並びの値は 10000 − 一致度×10000（小さいほど一致度が高い）。
    組み合わせは人数の2乗で増える（負荷試験。docs/deployment.md の 8.）ので、
    結果を変えずに次で減らす。
      * 性別と希望する相手の性別が合わない組は、まとめて飛ばす（one_way_conflicts と同じ規則）
      * 希望する居住地がある人は、そこに住む相手とだけ組み合わせる（同じ規則）
    最後は is_compatible（と、use_distance のときは距離の条件）で確かめるので、返す組は、
    すべての組を調べたときと同じになる。
    """
    # 性別と希望する相手の性別の組ごとに、居住地で分ける（中の番号は user_id の順）
    groups: dict[tuple[Any, Any], dict[Any, list[int]]] = {}
    for i, c in enumerate(people):
        groups.setdefault((c.gender, c.seeking_gender), {}).setdefault(c.prefecture, []).append(i)

    def accepts(seeking: Any, gender: Any) -> bool:
        # 希望する相手の性別か、相手の性別が分からなければ、衝突にしない（one_way_conflicts と同じ）
        return not seeking or not gender or seeking == gender

    def wanted_places(i: int) -> set[Any] | None:
        # 希望する居住地（なければ None）。居住地の分からない相手は衝突にしないので含める
        wanted = facts[i].get("prefectures")
        if not isinstance(wanted, list) or not wanted:
            return None
        return {place for place in wanted if isinstance(place, str)} | {None, ""}

    keys = list(groups)
    for gi, key_a in enumerate(keys):
        for key_b in keys[gi:]:
            if not (accepts(key_a[1], key_b[0]) and accepts(key_b[1], key_a[0])):
                continue
            places_b = groups[key_b]
            everyone_b = [j for members in places_b.values() for j in members]
            same_group = key_a == key_b
            for members_a in groups[key_a].values():
                for i in members_a:
                    places = wanted_places(i)
                    others = (
                        everyone_b
                        if places is None
                        else [j for place in places for j in places_b.get(place, ())]
                    )
                    for j in others:
                        if same_group and j <= i:
                            continue  # 同じ組どうしは、番号の小さい方から1回だけ調べる
                        x, y = (i, j) if i < j else (j, i)
                        if (people[x].user_id, people[y].user_id) in excluded:
                            continue
                        if not is_compatible(facts[x], facts[y]):
                            continue
                        if use_distance and not people[x].within_distance(people[y]):
                            continue
                        yield x, y, 10000 - round(_score(features[x], features[y]) * 10000)


def select_pairs(
    candidates: Iterable[Candidate],
    excluded: set[tuple[str, str]],
    remaining_quota: Mapping[str, int],
    today: date,
) -> list[SelectedPair]:
    """会話させるペアを選ぶ。一致度の高い順に、双方の枠が残っているペアを取る。

    枠が残っていない人は選ばれないので、はじめから組み合わせない。一致度と組は1つの整数
    （(並びの値 × n + i) × n + j）にまとめて持つ（組ごとのオブジェクトを作らず、メモリを抑える）。
    """
    pool = sorted(candidates, key=lambda c: c.user_id)
    left = [max(0, int(remaining_quota.get(c.user_id, 0))) for c in pool]
    people = [c for c, q in zip(pool, left, strict=True) if q > 0]
    left = [q for q in left if q > 0]
    facts = [c.facts(today) for c in people]
    features = [_features(c) for c in people]
    n = len(people)

    # 一致度の高い順（同じなら user_id の順）に並ぶ
    scored = [
        (rank * n + x) * n + y
        for x, y, rank in _compatible_pairs(people, facts, features, excluded, use_distance=True)
    ]
    scored.sort()
    selected: list[SelectedPair] = []
    for key in scored:
        x, y = divmod(key % (n * n), n)
        if left[x] > 0 and left[y] > 0:
            a, b = people[x], people[y]
            selected.append(SelectedPair(a=a, b=b, score=_score(features[x], features[y])))
            left[x] -= 1
            left[y] -= 1
    return selected


def rank_partners(
    candidates: Iterable[Candidate],
    excluded: set[tuple[str, str]],
    today: date,
    limit: int,
) -> dict[str, list[str]]:
    """さがすの一覧の候補（設計判断 122）。1人ごとに、互いの条件に合う人を、
    一致度の高い順に limit 人まで選ぶ。

    select_pairs と同じ条件（性別・年齢・地域・譲れない条件・ブロックと会話済みの組を除く）で
    選ぶ。距離の条件は使わない（一覧に出るかどうかから、お相手の位置を割り出せないように）。
    同じ一致度なら user_id の順。合う人がいない人も、空の一覧として含める
    （画面で「準備中」にしない）。
    """
    people = sorted(candidates, key=lambda c: c.user_id)
    if limit <= 0:
        return {}
    facts = [c.facts(today) for c in people]
    features = [_features(c) for c in people]
    # 1人ごとに、よい方から limit 人を残す。(−並びの値, −番号) の小さい順のヒープで、
    # いちばん悪い人を先頭に置く
    best: list[list[tuple[int, int]]] = [[] for _ in people]

    def keep(heap: list[tuple[int, int]], rank: int, other: int) -> None:
        item = (-rank, -other)
        if len(heap) < limit:
            heapq.heappush(heap, item)
        elif item > heap[0]:
            heapq.heapreplace(heap, item)

    for x, y, rank in _compatible_pairs(people, facts, features, excluded, use_distance=False):
        keep(best[x], rank, y)
        keep(best[y], rank, x)
    return {
        c.user_id: [people[-other].user_id for _, other in sorted(best[i], reverse=True)]
        for i, c in enumerate(people)
    }
