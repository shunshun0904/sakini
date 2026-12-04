"""運営への通知（通報の急増・審査の滞留）：送る・送れなかったら記録を戻す・メールの文面。"""

from typing import Any

import pytest

from sakini_worker import ops_alerts as oa
from sakini_worker.notify import ConsoleNotifier
from sakini_worker.repository import OpsAlert, SupabaseRepository

OPERATOR = "ops@example.com"
SITE = "https://sakini.example.jp/"


def spike(**overrides: Any) -> OpsAlert:
    values: dict[str, Any] = {
        "kind": "report_spike",
        "item_count": 6,
        "age_count": 0,
        "photo_count": 0,
        "oldest_at": "2026-11-23T10:00:00+00:00",
        "threshold": 5,
        "window_hours": 24,
        "notified_at": "2026-11-24T09:00:00+00:00",
    }
    values.update(overrides)
    return OpsAlert(**values)


def backlog(**overrides: Any) -> OpsAlert:
    values: dict[str, Any] = {
        "kind": "review_backlog",
        "item_count": 3,
        "age_count": 2,
        "photo_count": 1,
        "oldest_at": "2026-11-23T00:30:00+00:00",
        "threshold": 24,
        "window_hours": 24,
        "notified_at": "2026-11-24T09:00:00+00:00",
    }
    values.update(overrides)
    return OpsAlert(**values)


class FakeSource:
    def __init__(self, alerts: list[OpsAlert]) -> None:
        self.alerts = alerts
        self.claims = 0
        self.released: list[OpsAlert] = []

    def claim_ops_alerts(self) -> list[OpsAlert]:
        self.claims += 1
        return self.alerts

    def release_ops_alert(self, alert: OpsAlert) -> None:
        self.released.append(alert)


class FailingNotifier(ConsoleNotifier):
    def send(self, to: str, subject: str, text: str) -> bool:
        return False


def test_sends_each_claimed_alert_to_the_operator() -> None:
    source = FakeSource([spike(), backlog()])
    notifier = ConsoleNotifier()

    report = oa.run_ops_alerts(source, notifier, OPERATOR, SITE)

    assert (report.claimed, report.sent, report.failed, report.skipped) == (2, 2, 0, False)
    assert [to for to, _, _ in notifier.sent] == [OPERATOR, OPERATOR]
    assert source.released == []


def test_releases_alerts_that_could_not_be_sent() -> None:
    source = FakeSource([spike()])

    report = oa.run_ops_alerts(source, FailingNotifier(), OPERATOR, SITE)

    assert (report.sent, report.failed) == (0, 1)
    assert source.released == [spike()]


def test_does_nothing_without_an_operator_address() -> None:
    source = FakeSource([spike()])
    notifier = ConsoleNotifier()

    report = oa.run_ops_alerts(source, notifier, "", SITE)

    # 送り先がないのに「送った」と記録すると、設定したあとの最初の通知が遅れる
    assert report.skipped
    assert source.claims == 0
    assert notifier.sent == []


def test_a_failed_release_does_not_stop_the_rest(monkeypatch: pytest.MonkeyPatch) -> None:
    source = FakeSource([spike(), backlog()])

    def broken_release(_: OpsAlert) -> None:
        raise RuntimeError("db down")

    monkeypatch.setattr(source, "release_ops_alert", broken_release)
    report = oa.run_ops_alerts(source, FailingNotifier(), OPERATOR, SITE)
    assert (report.sent, report.failed) == (0, 2)


def test_report_spike_mail_has_the_count_the_rule_and_the_admin_link() -> None:
    subject, text = oa.alert_mail(spike(), SITE)
    assert subject == "【Sakini運営】通報が増えています（直近24時間で6件）"
    assert "（基準：5件以上）" in text
    assert "https://sakini.example.jp/admin/reports" in text
    assert "report_spike_threshold" in text


def test_review_backlog_mail_splits_age_checks_and_photos_in_japan_time() -> None:
    subject, text = oa.alert_mail(backlog(), SITE)
    assert subject == "【Sakini運営】審査が24時間以上待っています（3件）"
    assert "年齢確認：2件\n写真：1件" in text
    # 00:30 UTC は日本時間の 9:30
    assert "最も古い申請：2026年11月23日 9:30" in text
    assert "https://sakini.example.jp/admin/age-verifications" in text
    assert "https://sakini.example.jp/admin/photos" in text


def test_message_caution_mail_has_the_count_and_the_admin_link_without_the_text() -> None:
    alert = backlog(kind="message_caution", item_count=2, age_count=0, photo_count=0, threshold=1)
    subject, text = oa.alert_mail(alert, SITE)
    assert subject == "【Sakini運営】注意が出たメッセージがあります（2件）"
    assert "https://sakini.example.jp/admin/message-cautions" in text
    assert "2026年11月23日 9:30" in text  # 日本時間
    assert "副業" not in text  # メッセージの本文は書かない


def test_ai_chat_flag_mail_has_the_count_and_the_admin_link() -> None:
    """AIとの会話で見つかった質問（設計判断 190）。抜き書きは書かず、管理画面へ案内する。"""
    alert = backlog(
        kind="ai_chat_flag", item_count=3, age_count=0, photo_count=0, threshold=1, window_hours=0
    )
    subject, text = oa.alert_mail(alert, SITE)
    assert subject == "【Sakini運営】AIとの会話で確かめてほしい質問があります（3件）"
    assert "https://sakini.example.jp/admin/ai-chat-flags" in text
    assert "2026年11月23日 9:30" in text  # 日本時間
    assert "持ち主には見せていません" in text


def test_repository_reads_the_claimed_alerts(monkeypatch: pytest.MonkeyPatch) -> None:
    repo = SupabaseRepository("http://127.0.0.1:1", "secret")
    calls: list[tuple[str, dict[str, Any]]] = []

    def fake_rpc(fn: str, args: dict[str, Any]) -> Any:
        calls.append((fn, args))
        if fn == "claim_ops_alerts":
            return [
                {
                    "kind": "review_backlog",
                    "item_count": 3,
                    "age_count": 2,
                    "photo_count": 1,
                    "oldest_at": "2026-11-23T00:30:00+00:00",
                    "threshold": 24,
                    "window_hours": 24,
                    "notified_at": "2026-11-24T09:00:00+00:00",
                }
            ]
        return None

    monkeypatch.setattr(repo, "_rpc", fake_rpc)
    (claimed,) = repo.claim_ops_alerts()
    assert claimed == backlog()
    repo.release_ops_alert(claimed)
    assert calls == [
        ("claim_ops_alerts", {}),
        (
            "release_ops_alert",
            {"p_kind": "review_backlog", "p_notified_at": "2026-11-24T09:00:00+00:00"},
        ),
    ]
    repo.close()


class FakeCounts:
    def __init__(self, fail: bool = False) -> None:
        self.fail = fail
        self.calls = 0

    def record_daily_counts(self) -> None:
        self.calls += 1
        if self.fail:
            raise RuntimeError("db down")


def test_daily_counts_are_recorded_and_a_failure_does_not_stop_the_alerts() -> None:
    ok = FakeCounts()
    assert oa.record_daily_counts(ok) is True
    assert ok.calls == 1
    broken = FakeCounts(fail=True)
    assert oa.record_daily_counts(broken) is False  # 例外は外に出さない
    assert broken.calls == 1


def test_repository_records_the_daily_counts(monkeypatch: pytest.MonkeyPatch) -> None:
    repo = SupabaseRepository("http://127.0.0.1:1", "secret")
    calls: list[tuple[str, dict[str, Any]]] = []
    monkeypatch.setattr(repo, "_rpc", lambda fn, args: calls.append((fn, args)))
    repo.record_daily_counts()
    assert calls == [("record_daily_counts", {})]
    repo.close()


class FakeSignals:
    def __init__(self, fail: bool = False) -> None:
        self.fail = fail

    def prune_account_signals(self) -> int:
        if self.fail:
            raise RuntimeError("db down")
        return 3


def test_old_account_signals_are_pruned_and_a_failure_does_not_stop_the_alerts(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    # 端末と通信元の、長く使われていない記録を消す（設計判断 100）
    assert oa.prune_account_signals(FakeSignals()) == 3
    assert oa.prune_account_signals(FakeSignals(fail=True)) is None  # 例外は外に出さない
    repo = SupabaseRepository("http://127.0.0.1:1", "secret")
    calls: list[tuple[str, dict[str, Any]]] = []
    monkeypatch.setattr(repo, "_rpc", lambda fn, args: calls.append((fn, args)) or 2)
    assert repo.prune_account_signals() == 2
    assert calls == [("prune_account_signals", {})]
    repo.close()
