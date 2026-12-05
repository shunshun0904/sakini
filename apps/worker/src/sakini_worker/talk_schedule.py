"""AI どうしの数晩の会話で、その晩の発言を本人に見せる時刻を決める（設計判断 197）。

日次バッチ（毎晩1時ごろ）が、その晩の発言をまとめて作り、ここで決めた時刻（visible_at）と
一緒に残す。本人は、その時刻を過ぎた発言だけを読める（RLS）。

  * 深夜（quiet_start_hour 時〜quiet_end_hour 時。既定は1時〜6時）には見せない
  * 発言の約3分の2（evening_share）は夜（evening_start_hour 時〜翌 quiet_start_hour 時。
    既定は19時〜翌1時）、残りは昼（quiet_end_hour 時〜evening_start_hour 時）に見せる
  * 発言の間は min_gap_minutes 分（既定10分）以上あける
  * 時刻はランダム。ただし同じ会話・同じ晩なら同じ時刻になる（やり直しても変わらない）

時刻の決まりは、運営の設定（service_settings の talk_schedule）で変えられる。DB も同じ値を、いいねを
受け付け始める時刻（likes_open_day 晩目の quiet_end_hour 時）と返事の期限の見込みに使う。
"""

from __future__ import annotations

import logging
import math
import random
from collections.abc import Mapping
from dataclasses import dataclass
from datetime import date, datetime, timedelta
from typing import Any
from zoneinfo import ZoneInfo

logger = logging.getLogger("sakini_worker.talk_schedule")

JST = ZoneInfo("Asia/Tokyo")


@dataclass(frozen=True)
class TalkSchedule:
    """発言を見せる時刻の決まり（日本時間。service_settings の talk_schedule と同じ名前）。"""

    quiet_start_hour: int = 1  # 発言を見せない深夜の始まり（翌日の時刻）
    quiet_end_hour: int = 6  # 深夜の終わり（その日の昼の始まり）
    evening_start_hour: int = 19  # 夜の始まり
    evening_share: float = 0.67  # 夜に見せる発言の割合
    min_gap_minutes: int = 10  # 発言の間の最小の間隔（分）
    likes_open_day: int = 2  # いいねを受け付け始める晩（DB が使う）

    @classmethod
    def from_setting(cls, value: Any) -> TalkSchedule:
        """運営の設定の値から作る。ない値は既定値にし、合わない値のときは全部を既定値にする。"""
        default = cls()
        if not isinstance(value, Mapping):
            return default
        fields: dict[str, Any] = {}
        for name in (
            "quiet_start_hour",
            "quiet_end_hour",
            "evening_start_hour",
            "min_gap_minutes",
            "likes_open_day",
        ):
            raw = value.get(name)
            if isinstance(raw, int | float) and not isinstance(raw, bool) and raw == int(raw):
                fields[name] = int(raw)
        raw_share = value.get("evening_share")
        if isinstance(raw_share, int | float) and not isinstance(raw_share, bool):
            fields["evening_share"] = float(raw_share)
        schedule = cls(**{**default.__dict__, **fields})
        if not schedule.valid():
            logger.warning("talk_schedule is invalid: the default schedule is used instead")
            return default
        return schedule

    def valid(self) -> bool:
        # 深夜は日付をまたいだ後（0時〜）に始まり、昼が始まる前に終わる。夜は昼のあとに始まる
        return (
            0 <= self.quiet_start_hour < self.quiet_end_hour < self.evening_start_hour <= 23
            and 0.0 <= self.evening_share <= 1.0
            and 0 <= self.min_gap_minutes <= 120
            and self.likes_open_day >= 1
        )

    def day_start(self, run_date: date) -> datetime:
        """その晩の発言を見せ始める時刻（run_date の quiet_end_hour 時）。"""
        return _jst_at(run_date, self.quiet_end_hour)

    def evening_start(self, run_date: date) -> datetime:
        return _jst_at(run_date, self.evening_start_hour)

    def night_end(self, run_date: date) -> datetime:
        """その晩の発言を見せ終える時刻（翌日の quiet_start_hour 時。これより前に全部見せる）。"""
        return _jst_at(run_date + timedelta(days=1), self.quiet_start_hour)


def _jst_at(day: date, hour: int) -> datetime:
    return datetime(day.year, day.month, day.day, hour, tzinfo=JST)


def reveal_times(
    run_date: date,
    count: int,
    schedule: TalkSchedule,
    *,
    not_before: datetime,
    rng: random.Random,
) -> list[datetime]:
    """その晩の count 個の発言を見せる時刻（発言の順に並ぶ）を返す。

    not_before は、これより前には見せない時刻
    （いまの時刻と、前の晩の最後の発言の時刻＋間隔の、遅い方）。
    バッチが遅れて昼の時間帯が残っていないときは、全部を夜に見せる。その晩の時間帯に収まらないほど
    遅れたときは、間隔を詰めて、残りの時間に並べる（それもないときは、not_before から1分ずつ）。
    """
    if count <= 0:
        return []
    gap = timedelta(minutes=schedule.min_gap_minutes)
    start = max(schedule.day_start(run_date), not_before)
    evening = schedule.evening_start(run_date)
    end = schedule.night_end(run_date)

    evening_count = _stochastic_round(count * schedule.evening_share, rng)
    evening_count = min(max(evening_count, 0), count)
    day_count = count - evening_count
    # 昼に見せる分が、残りの昼の時間に間隔をあけて収まらなければ、全部を夜に回す
    if day_count and evening - start < gap * day_count:
        day_count, evening_count = 0, count

    times = _spaced(day_count, start, evening, gap, rng)
    evening_from = max(evening, start, times[-1] + gap if times else start)
    times += _spaced(evening_count, evening_from, end, gap, rng)
    return [t.replace(microsecond=0) for t in times]


def _stochastic_round(value: float, rng: random.Random) -> int:
    """小数の部分の確率で切り上げる（平均すると value になる）。"""
    floor = math.floor(value)
    return floor + (1 if rng.random() < value - floor else 0)


def _spaced(
    count: int, start: datetime, end: datetime, gap: timedelta, rng: random.Random
) -> list[datetime]:
    """[start, end) に、間隔 gap 以上あけた count 個のランダムな時刻を、早い順に返す。

    収まらなければ、間隔を詰めて等間隔に並べる（end が start より前なら、start から1分ずつ）。
    """
    if count <= 0:
        return []
    span = (end - start).total_seconds()
    need = gap.total_seconds() * (count - 1)
    if span <= 0:
        return [start + timedelta(minutes=i) for i in range(count)]
    if span - need <= 0:
        step = span / count
        return [start + timedelta(seconds=step * i) for i in range(count)]
    # 間隔の分を除いた長さの中で、ランダムな点を選んで並べ、i 番目に i 個分の間隔を足す
    # （どの2点も gap 以上はなれ、最後の点も end より前に収まる）
    room = span - need
    points = sorted(rng.uniform(0, room) for _ in range(count))
    return [start + timedelta(seconds=p + gap.total_seconds() * i) for i, p in enumerate(points)]
