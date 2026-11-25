"""未読のメッセージのメール通知（送る・送れなかったら記録を戻す・メールの文面）。"""

from collections.abc import Sequence
from typing import Any

import pytest

from sakini_worker import message_notifications as mn
from sakini_worker.notify import ConsoleNotifier
from sakini_worker.push import PushMessage, PushResult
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
        self.include_push: list[bool] = []
        self.released: list[MessageNotification] = []
        self.deleted_tokens: list[str] = []

    def claim_message_notifications(
        self, delay_minutes: int, limit: int, include_push: bool = False
    ) -> list[MessageNotification]:
        self.claims.append((delay_minutes, limit))
        self.include_push.append(include_push)
        return self.items

    def release_message_notification(self, item: MessageNotification) -> None:
        self.released.append(item)

    def delete_push_tokens(self, tokens: list[str]) -> int:
        self.deleted_tokens += tokens
        return len(tokens)


class FakePush:
    """プッシュ通知を送ったことにする。unregistered の宛先は届かなくなったものとして返す。"""

    def __init__(self, failing: set[str] | None = None, unregistered: set[str] | None = None):
        self.failing = failing or set()
        self.unregistered = unregistered or set()
        self.sent: list[PushMessage] = []

    def send(self, messages: Sequence[PushMessage]) -> PushResult:
        result = PushResult()
        for message in messages:
            if message.to in self.failing or message.to in self.unregistered:
                result.failed += 1
                if message.to in self.unregistered:
                    result.unregistered.append(message.to)
                continue
            self.sent.append(message)
            result.sent += 1
        return result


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


def test_without_push_the_claim_is_the_same_as_before() -> None:
    source = FakeSource([item()])
    mn.run_message_notifications(source, ConsoleNotifier(), "https://sakini.example.jp")
    # プッシュ通知を使わないときは、前の版と同じ呼び方（メールの通知をオンにしている人だけ）
    assert source.include_push == [False]


def test_push_goes_to_every_device_and_mail_only_when_allowed() -> None:
    both = item(push_tokens=("ExponentPushToken[a1]", "ExponentPushToken[a2]"))
    push_only = item(
        match_id="m2",
        email="c@example.com",
        email_enabled=False,
        push_tokens=("ExponentPushToken[c]",),
    )
    source = FakeSource([both, push_only])
    notifier = ConsoleNotifier()
    push = FakePush()

    report = mn.run_message_notifications(source, notifier, "https://sakini.example.jp", push=push)

    assert source.include_push == [True]
    # メールを止めた人にはメールを送らず、プッシュ通知だけを送る
    assert [to for to, _, _ in notifier.sent] == ["hiyori@example.com"]
    assert [m.to for m in push.sent] == [
        "ExponentPushToken[a1]",
        "ExponentPushToken[a2]",
        "ExponentPushToken[c]",
    ]
    first = push.sent[0]
    assert (first.title, first.url) == ("みなとさんからメッセージ", "/messages/m1")
    assert first.body == "新しいメッセージが届いています（未読 2件）。"
    assert (report.sent, report.pushed, report.failed) == (1, 3, 0)
    assert source.released == []


def test_one_delivered_channel_is_enough_and_dead_devices_are_forgotten() -> None:
    mail_failed = item(email="down@example.com", push_tokens=("ExponentPushToken[ok]",))
    nothing = item(
        match_id="m2",
        email_enabled=False,
        push_tokens=("ExponentPushToken[gone]", "ExponentPushToken[busy]"),
    )
    source = FakeSource([mail_failed, nothing])
    push = FakePush(failing={"ExponentPushToken[busy]"}, unregistered={"ExponentPushToken[gone]"})

    report = mn.run_message_notifications(
        source, FailingNotifier({"down@example.com"}), "https://sakini.example.jp", push=push
    )

    # メールが届かなくてもプッシュ通知が届いたら、記録は戻さない。どれも届かなかったら戻す
    assert (report.sent, report.pushed, report.push_failed, report.failed) == (0, 1, 2, 1)
    assert source.released == [nothing]
    # アプリを消した端末など、届かなくなった宛先は消す
    assert source.deleted_tokens == ["ExponentPushToken[gone]"]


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
    # プッシュ通知も使うときだけ、新しい引数を付ける（DB の前の版でも呼べるように）
    repo.claim_message_notifications(15, 200, include_push=True)
    assert calls.pop() == (
        "claim_message_notifications",
        {"p_delay": "15 minutes", "p_limit": 200, "p_include_push": True},
    )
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
