"""発言を見せる時刻の決まり（設計判断 197）。

深夜（1時〜6時）には見せない・約3分の2を夜（19時〜翌1時）に・発言の間は10分以上、を確かめる。
"""

from __future__ import annotations

import itertools
import random
import re
from datetime import date, datetime, timedelta
from pathlib import Path

import pytest

from sakini_worker.config import Settings
from sakini_worker.talk_schedule import JST, TalkSchedule, reveal_times

RUN_DATE = date(2026, 11, 24)
BATCH_AT = datetime(2026, 11, 24, 1, 0, tzinfo=JST)  # 日次バッチは1時ごろに動く


def at(hour: int, minute: int = 0, day: int = 24) -> datetime:
    return datetime(2026, 11, day, hour, minute, tzinfo=JST)


def gaps(times: list[datetime]) -> list[timedelta]:
    return [later - earlier for earlier, later in itertools.pairwise(times)]


def test_daily_batch_runs_when_the_quiet_hours_start() -> None:
    # 日次バッチは深夜（1時〜6時）の始まりに動き、その日の発言を6時から翌1時までに見せる。
    # ワーカーの既定（Sentry Crons の見張り）と Terraform の既定（EventBridge Scheduler）をそろえる
    hour = TalkSchedule().quiet_start_hour
    assert Settings.model_fields["batch_cron"].default == f"0 {hour} * * *"
    variables = Path(__file__).resolve().parents[3] / "infra" / "terraform" / "app" / "variables.tf"
    if not variables.exists():
        pytest.skip("Terraform の設定がない（ワーカーだけを取り出したとき）")
    text = variables.read_text(encoding="utf-8")
    schedule = re.search(r'variable "batch_schedule" \{[^}]*default\s*=\s*"([^"]*)"', text)
    cron = re.search(r'variable "batch_cron" \{[^}]*default\s*=\s*"([^"]*)"', text)
    assert schedule and schedule.group(1) == f"cron(0 {hour} * * ? *)"
    assert cron and cron.group(1) == f"0 {hour} * * *"


def test_default_schedule_matches_the_owner_decision() -> None:
    schedule = TalkSchedule()
    assert schedule.valid()
    assert schedule.day_start(RUN_DATE) == at(6)
    assert schedule.evening_start(RUN_DATE) == at(19)
    # 翌日の1時までに、その晩の発言を全部見せる
    assert schedule.night_end(RUN_DATE) == at(1, day=25)
    assert schedule.likes_open_day == 2


@pytest.mark.parametrize("value", [None, "", [], 3, "talk"])
def test_setting_that_is_not_an_object_uses_the_default(value: object) -> None:
    assert TalkSchedule.from_setting(value) == TalkSchedule()


def test_setting_overrides_only_the_given_values() -> None:
    schedule = TalkSchedule.from_setting({"min_gap_minutes": 30, "evening_share": 1})
    assert schedule == TalkSchedule(min_gap_minutes=30, evening_share=1.0)
    # 整数の値の小数（6.0）は受け付け、半端な値（6.5）・真偽値・文字列は無視する
    assert TalkSchedule.from_setting(
        {"quiet_end_hour": 7.0, "evening_start_hour": 18.5, "min_gap_minutes": True}
    ) == TalkSchedule(quiet_end_hour=7)
    assert TalkSchedule.from_setting({"evening_share": "0.5"}) == TalkSchedule()


@pytest.mark.parametrize(
    "value",
    [
        {"quiet_start_hour": 6, "quiet_end_hour": 6},  # 深夜の長さが0
        {"quiet_end_hour": 20},  # 夜が始まった後に昼が始まる
        {"evening_start_hour": 24},
        {"quiet_start_hour": -1},
        {"evening_share": 1.5},
        {"evening_share": -0.1},
        {"min_gap_minutes": 121},
        {"min_gap_minutes": -1},
        {"likes_open_day": 0},
    ],
)
def test_setting_that_does_not_fit_uses_the_whole_default(value: dict[str, object]) -> None:
    # 一部だけ直すと、運営の意図と違う組み合わせになりうるので、全部を既定値にする
    assert TalkSchedule.from_setting({"min_gap_minutes": 30, **value}) == TalkSchedule()


def test_no_messages_need_no_times() -> None:
    rng = random.Random(1)
    assert reveal_times(RUN_DATE, 0, TalkSchedule(), not_before=BATCH_AT, rng=rng) == []


@pytest.mark.parametrize("seed", range(200))
def test_times_skip_the_quiet_hours_and_keep_the_gap(seed: int) -> None:
    times = reveal_times(RUN_DATE, 6, TalkSchedule(), not_before=BATCH_AT, rng=random.Random(seed))

    assert len(times) == 6
    assert times == sorted(times)
    # 6時から翌1時の間（深夜の1時〜6時には見せない）
    assert all(at(6) <= t < at(1, day=25) for t in times)
    assert all(g >= timedelta(minutes=10) for g in gaps(times))
    assert all(t.microsecond == 0 for t in times)


def test_about_two_thirds_are_shown_in_the_evening() -> None:
    evening = total = 0
    for seed in range(600):
        times = reveal_times(
            RUN_DATE, 6, TalkSchedule(), not_before=BATCH_AT, rng=random.Random(seed)
        )
        evening += sum(t >= at(19) for t in times)
        total += len(times)
    assert 0.62 <= evening / total <= 0.72


def test_operator_can_show_everything_in_the_evening_or_in_the_day() -> None:
    all_evening = TalkSchedule(evening_share=1.0)
    times = reveal_times(RUN_DATE, 6, all_evening, not_before=BATCH_AT, rng=random.Random(3))
    assert all(at(19) <= t < at(1, day=25) for t in times)

    all_day = TalkSchedule(evening_share=0.0)
    times = reveal_times(RUN_DATE, 6, all_day, not_before=BATCH_AT, rng=random.Random(3))
    assert all(at(6) <= t < at(19) for t in times)


def test_same_talk_and_night_get_the_same_times() -> None:
    first = reveal_times(
        RUN_DATE, 6, TalkSchedule(), not_before=BATCH_AT, rng=random.Random("s1:2:2026-11-24")
    )
    again = reveal_times(
        RUN_DATE, 6, TalkSchedule(), not_before=BATCH_AT, rng=random.Random("s1:2:2026-11-24")
    )
    other = reveal_times(
        RUN_DATE, 6, TalkSchedule(), not_before=BATCH_AT, rng=random.Random("s2:2:2026-11-24")
    )
    assert first == again
    assert first != other


def test_late_batch_shows_everything_after_it_ran() -> None:
    # 昼の時間帯が残っていなければ、全部を夜に見せる
    for seed in range(50):
        times = reveal_times(
            RUN_DATE, 6, TalkSchedule(), not_before=at(20), rng=random.Random(seed)
        )
        assert all(at(20) <= t < at(1, day=25) for t in times)
        assert all(g >= timedelta(minutes=10) for g in gaps(times))


def test_day_messages_move_to_the_evening_when_the_day_has_no_room() -> None:
    # 昼の残りは5分しかなく、6発言を10分おきに並べられない
    times = reveal_times(
        RUN_DATE,
        6,
        TalkSchedule(evening_share=0.0),
        not_before=at(18, 55),
        rng=random.Random(5),
    )
    assert all(at(19) <= t < at(1, day=25) for t in times)


def test_evening_part_keeps_the_gap_after_the_day_part() -> None:
    for seed in range(50):
        # 半分ずつ（昼1・夜1）。昼の発言が19時の直前でも、夜の発言は10分以上あける
        times = reveal_times(
            RUN_DATE,
            2,
            TalkSchedule(evening_share=0.5),
            not_before=at(18, 40),
            rng=random.Random(seed),
        )
        day, evening = times
        assert at(18, 40) <= day < at(19) <= evening
        assert evening - day >= timedelta(minutes=10)


def test_times_start_after_not_before() -> None:
    # not_before（いまの時刻と、前の晩の最後の発言の時刻＋間隔の、遅い方）より前には見せない
    not_before = at(6, 15)
    times = reveal_times(RUN_DATE, 6, TalkSchedule(), not_before=not_before, rng=random.Random(9))
    assert min(times) >= not_before


def test_too_late_batch_squeezes_the_gap_into_the_rest_of_the_night() -> None:
    # 翌0時50分に動いたバッチ：残り10分に6発言を並べる（間隔は詰める）
    times = reveal_times(
        RUN_DATE, 6, TalkSchedule(), not_before=at(0, 50, day=25), rng=random.Random(1)
    )
    assert times == sorted(times)
    assert all(at(0, 50, day=25) <= t < at(1, day=25) for t in times)


def test_batch_after_the_night_shows_one_message_a_minute() -> None:
    # その晩の時間帯を過ぎてしまったら、動いた時刻から1分ずつ
    start = at(2, 0, day=25)
    times = reveal_times(RUN_DATE, 3, TalkSchedule(), not_before=start, rng=random.Random(1))
    assert times == [start, start + timedelta(minutes=1), start + timedelta(minutes=2)]
