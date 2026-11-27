"""3・6・12か月のプランの更新の前のお知らせ（設計判断 133）。

送る・送れなかったら記録を戻す・メールの文面。
"""

from typing import Any

import pytest

from sakini_worker import renewal_reminders as rr
from sakini_worker.notify import ConsoleNotifier
from sakini_worker.repository import RenewalReminder, SupabaseRepository


def item(**overrides: Any) -> RenewalReminder:
    values: dict[str, Any] = {
        "user_id": "u1",
        "email": "kanata@example.com",
        "plan_months": 12,
        # 日本時間の 2026年12月4日 10:00
        "current_period_end": "2026-12-04T01:00:00+00:00",
        "provider": "stripe",
    }
    values.update(overrides)
    return RenewalReminder(**values)


class FakeSource:
    def __init__(self, items: list[RenewalReminder]) -> None:
        self.items = items
        self.claims: list[tuple[int, int]] = []
        self.released: list[RenewalReminder] = []

    def claim_renewal_reminders(self, within_days: int, limit: int) -> list[RenewalReminder]:
        self.claims.append((within_days, limit))
        return self.items

    def release_renewal_reminder(self, item: RenewalReminder) -> None:
        self.released.append(item)


class FailingNotifier(ConsoleNotifier):
    def __init__(self, fail_to: set[str]) -> None:
        super().__init__()
        self.fail_to = fail_to

    def send(self, to: str, subject: str, text: str) -> bool:
        if to in self.fail_to:
            return False
        return super().send(to, subject, text)


def test_sends_one_mail_per_claimed_member_within_seven_days() -> None:
    source = FakeSource([item(), item(user_id="u2", email="b@example.com", plan_months=3)])
    notifier = ConsoleNotifier()

    report = rr.run_renewal_reminders(source, notifier, "https://sakini.example.jp/")

    assert source.claims == [(7, 500)]
    assert (report.claimed, report.sent, report.failed) == (2, 2, 0)
    assert [to for to, _, _ in notifier.sent] == ["kanata@example.com", "b@example.com"]
    assert source.released == []


def test_releases_the_reminders_that_could_not_be_sent() -> None:
    failed = item(user_id="u2", email="down@example.com")
    source = FakeSource([item(), failed])

    report = rr.run_renewal_reminders(
        source, FailingNotifier({"down@example.com"}), "https://sakini.example.jp"
    )

    assert (report.claimed, report.sent, report.failed) == (2, 1, 1)
    assert source.released == [failed]


def test_a_failed_release_does_not_stop_the_rest(monkeypatch: pytest.MonkeyPatch) -> None:
    source = FakeSource([item(email="down@example.com"), item(user_id="u2", email="b@example.com")])

    def broken_release(_: RenewalReminder) -> None:
        raise RuntimeError("db down")

    monkeypatch.setattr(source, "release_renewal_reminder", broken_release)
    report = rr.run_renewal_reminders(
        source, FailingNotifier({"down@example.com"}), "https://sakini.example.jp"
    )
    assert (report.sent, report.failed) == (1, 1)


def test_the_mail_tells_the_plan_the_date_in_japan_the_amount_and_how_to_cancel_on_the_web() -> (
    None
):
    subject, text = rr.renewal_mail(item(), "https://sakini.example.jp/")

    assert subject == "【Sakini】有料会員（12か月プラン）の更新のお知らせ"
    assert (
        "2026年12月4日に自動で更新され、12か月分の 23,760円（税込）をお支払いいただきます" in text
    )
    assert (
        "マイページの「お支払い・解約の管理」から解約できます。\nhttps://sakini.example.jp/mypage"
        in text
    )
    assert "更新日より前に解約してください" in text
    assert "Google Play" not in text


def test_google_play_members_are_told_to_cancel_in_google_play() -> None:
    _, text = rr.renewal_mail(
        item(plan_months=6, provider="google_play", current_period_end="2026-12-31T15:30:00Z"),
        "https://sakini.example.jp",
    )
    # 日本時間では翌日（2027年1月1日 0:30）
    assert "2027年1月1日に自動で更新され、6か月分の 14,280円（税込）" in text
    assert "Google Play ストアの「定期購入」から解約できます" in text
    assert "/mypage" not in text


def test_the_amounts_come_from_the_shared_plan_list() -> None:
    assert rr.plan_totals() == {1: 2980, 3: 8040, 6: 14280, 12: 23760}
    # 知らない期間でも、額を書かずに送る
    _, text = rr.renewal_mail(item(plan_months=2), "https://sakini.example.jp")
    assert "2か月分をお支払いいただきます" in text


def test_repository_calls_the_claim_and_release_functions(monkeypatch: pytest.MonkeyPatch) -> None:
    repo = SupabaseRepository("http://127.0.0.1:1", "secret")
    calls: list[tuple[str, dict[str, Any]]] = []

    def fake_rpc(fn: str, args: dict[str, Any]) -> Any:
        calls.append((fn, args))
        if fn == "claim_renewal_reminders":
            return [
                {
                    "user_id": "u1",
                    "email": "kanata@example.com",
                    "plan_months": 12,
                    "current_period_end": "2026-12-04T01:00:00+00:00",
                    "provider": "stripe",
                }
            ]
        return None

    monkeypatch.setattr(repo, "_rpc", fake_rpc)
    (claimed,) = repo.claim_renewal_reminders(7, 500)
    assert claimed == item()
    repo.release_renewal_reminder(claimed)
    assert calls == [
        ("claim_renewal_reminders", {"p_within_days": 7, "p_limit": 500}),
        (
            "release_renewal_reminder",
            {"p_user_id": "u1", "p_period_end": "2026-12-04T01:00:00+00:00"},
        ),
    ]
    repo.close()
