"""未読のメッセージのメール通知（送る・送れなかったら記録を戻す・メールの文面）。"""

from typing import Any

import pytest

from sakini_worker import message_notifications as mn
from sakini_worker.notify import ConsoleNotifier
from sakini_worker.repository import MessageNotification, SupabaseRepository


def item(**overrides: Any) -> MessageNotification:
    values: dict[str, Any] = {
        "match_id": "m1",
        "recipient_id": "u1",
        "email": "hiyori@example.com",
        "recipient_name": "ひより",
        "counterpart_name": "みなと",
        "unread_count": 2,
        "notified_at": "2026-11-24T09:00:00+00:00",
    }
    values.update(overrides)
    return MessageNotification(**values)


class FakeSource:
    def __init__(self, items: list[MessageNotification]) -> None:
        self.items = items
        self.claims: list[tuple[int, int]] = []
        self.released: list[MessageNotification] = []

    def claim_message_notifications(
        self, delay_minutes: int, limit: int
    ) -> list[MessageNotification]:
        self.claims.append((delay_minutes, limit))
        return self.items

    def release_message_notification(self, item: MessageNotification) -> None:
        self.released.append(item)


class FailingNotifier(ConsoleNotifier):
    def __init__(self, fail_to: set[str]) -> None:
        super().__init__()
        self.fail_to = fail_to

    def send(self, to: str, subject: str, text: str) -> bool:
        if to in self.fail_to:
            return False
        return super().send(to, subject, text)


def test_sends_one_mail_per_claimed_notification() -> None:
    source = FakeSource([item(), item(match_id="m2", email="b@example.com", recipient_name="")])
    notifier = ConsoleNotifier()

    report = mn.run_message_notifications(source, notifier, "https://sakini.example.jp/")

    assert source.claims == [(15, 200)]
    assert (report.claimed, report.sent, report.failed) == (2, 2, 0)
    assert [to for to, _, _ in notifier.sent] == ["hiyori@example.com", "b@example.com"]
    assert source.released == []


def test_releases_the_notifications_that_could_not_be_sent() -> None:
    failed = item(match_id="m2", email="down@example.com")
    source = FakeSource([item(), failed])
    notifier = FailingNotifier({"down@example.com"})

    report = mn.run_message_notifications(source, notifier, "https://sakini.example.jp")

    assert (report.sent, report.failed) == (1, 1)
    assert source.released == [failed]


def test_a_failed_release_does_not_stop_the_rest(monkeypatch: pytest.MonkeyPatch) -> None:
    source = FakeSource([item(email="down@example.com"), item(match_id="m2")])

    def broken_release(_: MessageNotification) -> None:
        raise RuntimeError("db down")

    monkeypatch.setattr(source, "release_message_notification", broken_release)
    report = mn.run_message_notifications(
        source, FailingNotifier({"down@example.com"}), "https://sakini.example.jp"
    )
    assert (report.sent, report.failed) == (1, 1)


def test_the_mail_names_the_partner_and_links_to_the_chat_without_the_message_body() -> None:
    subject, text = mn.message_mail(item(), "https://sakini.example.jp/")
    assert subject == "【Sakini】みなとさんからメッセージが届いています"
    assert text.startswith("ひよりさん\n")
    assert "（未読 2件）" in text
    assert "https://sakini.example.jp/messages/m1" in text
    assert "https://sakini.example.jp/settings" in text


def test_the_mail_works_without_names() -> None:
    subject, text = mn.message_mail(
        item(recipient_name="", counterpart_name=""), "https://sakini.example.jp"
    )
    assert subject == "【Sakini】お相手からメッセージが届いています"
    assert text.startswith("こんにちは\n")


def test_repository_passes_the_delay_as_an_interval(monkeypatch: pytest.MonkeyPatch) -> None:
    repo = SupabaseRepository("http://127.0.0.1:1", "secret")
    calls: list[tuple[str, dict[str, Any]]] = []

    def fake_rpc(fn: str, args: dict[str, Any]) -> Any:
        calls.append((fn, args))
        if fn == "claim_message_notifications":
            return [
                {
                    "match_id": "m1",
                    "recipient_id": "u1",
                    "email": "a@example.com",
                    "recipient_name": None,
                    "counterpart_name": "みなと",
                    "unread_count": 3,
                    "notified_at": "2026-11-24T09:00:00+00:00",
                }
            ]
        return None

    monkeypatch.setattr(repo, "_rpc", fake_rpc)
    (claimed,) = repo.claim_message_notifications(15, 200)
    assert claimed == item(email="a@example.com", recipient_name="", unread_count=3)
    repo.release_message_notification(claimed)
    assert calls == [
        ("claim_message_notifications", {"p_delay": "15 minutes", "p_limit": 200}),
        (
            "release_message_notification",
            {
                "p_match_id": "m1",
                "p_recipient_id": "u1",
                "p_notified_at": "2026-11-24T09:00:00+00:00",
            },
        ),
    ]
    repo.close()
