"""AI どうしの数晩の会話の知らせ（設計判断 197）。

始まり・終わりはメールとプッシュ通知（同じ回の同じ人・同じ種類は1通にまとめる）、途中はプッシュ通知だけ
（1日1通）。届けられなかったら記録を戻す。お相手の名前は書かない（設計判断 21）。
"""

from __future__ import annotations

from collections.abc import Sequence
from typing import Any

import pytest

from sakini_worker import message_notifications as mn
from sakini_worker import talk_notifications as tn
from sakini_worker.config import Settings
from sakini_worker.notify import ConsoleNotifier
from sakini_worker.push import PushMessage, PushResult
from sakini_worker.repository import SupabaseRepository, TalkNotification, TalkProgressPush

SITE = "https://sakini.example.jp"


def notice(**overrides: Any) -> TalkNotification:
    values: dict[str, Any] = {
        "kind": "start",
        "proposal_id": "p1",
        "recipient_id": "u1",
        "email": "hiyori@example.com",
        "recipient_name": "ひより",
        "likes_from": "2026-11-24T21:00:00+00:00",  # 11月25日（水）6:00
        "expires_at": "2026-11-29T16:00:00+00:00",  # 11月30日（月）1:00
        "notified_at": "2026-11-24T10:00:00+00:00",
    }
    values.update(overrides)
    return TalkNotification(**values)


def progress(**overrides: Any) -> TalkProgressPush:
    values: dict[str, Any] = {
        "recipient_id": "u1",
        "day": "2026-11-25",
        "proposal_id": "p1",
        "talks": 1,
        "pushed_at": "2026-11-25T11:00:00+00:00",
        "push_tokens": ("ExponentPushToken[u1]",),
    }
    values.update(overrides)
    return TalkProgressPush(**values)


class FakeSource:
    def __init__(
        self,
        items: list[TalkNotification] | None = None,
        progress_pushes: list[TalkProgressPush] | None = None,
        fail_release: bool = False,
    ) -> None:
        self.items = items or []
        self.progress_pushes = progress_pushes or []
        self.fail_release = fail_release
        self.claims: list[tuple[int, bool]] = []
        self.progress_claims: list[int] = []
        self.released: list[TalkNotification] = []
        self.released_progress: list[TalkProgressPush] = []
        self.deleted_tokens: list[str] = []

    def claim_talk_notifications(
        self, limit: int, include_push: bool = False
    ) -> list[TalkNotification]:
        self.claims.append((limit, include_push))
        return self.items

    def release_talk_notification(self, item: TalkNotification) -> None:
        if self.fail_release:
            raise RuntimeError("db down")
        self.released.append(item)

    def claim_talk_progress_pushes(self, limit: int) -> list[TalkProgressPush]:
        self.progress_claims.append(limit)
        return self.progress_pushes

    def release_talk_progress_push(self, item: TalkProgressPush) -> None:
        self.released_progress.append(item)

    def delete_push_tokens(self, tokens: list[str]) -> int:
        self.deleted_tokens += tokens
        return len(tokens)


class FakePush:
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
    def send(self, to: str, subject: str, text: str) -> bool:
        return False


def test_start_mail_says_when_likes_open_and_links_to_the_matching() -> None:
    source = FakeSource([notice()])
    notifier = ConsoleNotifier()

    report = tn.run_talk_notifications(source, notifier, SITE)

    # プッシュ通知を使わないときは、メールの通知をオンにしている人だけを取り出す
    assert source.claims == [(tn.LIMIT_PER_RUN, False)]
    ((to, subject, text),) = notifier.sent
    assert to == "hiyori@example.com"
    assert subject == "【Sakini】AIマッチングしました"
    assert text.startswith("ひよりさん\n\nAIマッチングしました。")
    assert "これから数日かけて話します" in text
    assert "「いいね」は11月25日（水）6:00からできます。" in text
    assert f"{SITE}/proposals/p1\n" in text
    assert f"{SITE}/settings" in text
    assert (report.started, report.ended, report.mails, report.failed) == (1, 0, 1, 0)


def test_notices_for_the_same_person_are_put_together_in_one_mail() -> None:
    items = [
        notice(proposal_id="p1"),
        notice(proposal_id="p2"),
        notice(proposal_id="p3", recipient_id="u2", email="minato@example.com", recipient_name=""),
        notice(proposal_id="p4", kind="end"),
    ]
    notifier = ConsoleNotifier()

    report = tn.run_talk_notifications(FakeSource(items), notifier, SITE)

    assert [(to, subject) for to, subject, _ in notifier.sent] == [
        ("hiyori@example.com", "【Sakini】AIマッチングしました"),
        ("minato@example.com", "【Sakini】AIマッチングしました"),
        ("hiyori@example.com", "【Sakini】AIどうしの会話が終わりました"),
    ]
    two = notifier.sent[0][2]
    assert "AIマッチングしました（お相手 2人）。" in two
    # 2人以上なら一覧へ
    assert f"{SITE}/proposals\n" in two
    assert notifier.sent[1][2].startswith("こんにちは\n")
    assert (report.started, report.ended, report.mails) == (3, 1, 3)


def test_end_mail_asks_to_answer_by_the_deadline() -> None:
    subject, text = tn.talk_mail("end", [notice(kind="end")], SITE)
    assert subject == "【Sakini】AIどうしの会話が終わりました"
    assert "AIマッチングしたお相手との、AIどうしの会話が終わりました。" in text
    assert "「AIの感想」" in text
    assert "期限（11月30日（月）1:00）までに「いいね」か「見送る」を選びましょう。" in text

    # 期限が違う会話をまとめたときは、画面で確かめてもらう
    _, mixed = tn.talk_mail(
        "end",
        [notice(kind="end"), notice(kind="end", proposal_id="p2", expires_at=None)],
        SITE,
    )
    assert "お相手 2人との" in mixed
    assert "期限（AIマッチングの画面に出ます）までに" in mixed


def test_start_mail_without_a_common_likes_time_points_to_the_screen() -> None:
    _, text = tn.talk_mail(
        "start",
        [notice(), notice(proposal_id="p2", likes_from="2026-11-25T21:00:00+00:00")],
        SITE,
    )
    assert "「いいね」は会話の途中からできます（日時はAIマッチングの画面に出ます）。" in text


def test_push_goes_to_every_device_and_mail_only_when_allowed() -> None:
    both = notice(push_tokens=("ExponentPushToken[a1]", "ExponentPushToken[a2]"))
    push_only = notice(
        kind="end",
        proposal_id="p2",
        recipient_id="u2",
        email="c@example.com",
        email_enabled=False,
        push_tokens=("ExponentPushToken[c]",),
    )
    source = FakeSource([both, push_only])
    notifier = ConsoleNotifier()
    push = FakePush()

    report = tn.run_talk_notifications(source, notifier, SITE, push=push)

    assert source.claims == [(tn.LIMIT_PER_RUN, True)]
    assert [to for to, _, _ in notifier.sent] == ["hiyori@example.com"]
    assert [(m.to, m.title, m.url) for m in push.sent] == [
        ("ExponentPushToken[a1]", "AIマッチングしました", "/proposals/p1"),
        ("ExponentPushToken[a2]", "AIマッチングしました", "/proposals/p1"),
        ("ExponentPushToken[c]", "AIどうしの会話が終わりました", "/proposals/p2"),
    ]
    assert push.sent[0].body == "あなたのAIとお相手のAIが話し始めました。会話を読んでみましょう。"
    assert push.sent[2].body == "会話の全体とAIの感想を読んで、本マッチングするか決めましょう。"
    assert (report.mails, report.pushed, report.failed) == (1, 3, 0)
    assert source.released == []


def test_grouped_push_counts_the_people_and_opens_the_list() -> None:
    title, body, url = tn.talk_push("start", [notice(), notice(proposal_id="p2")])
    assert (title, url) == ("AIマッチングしました", "/proposals")
    assert body == "AIマッチングしたお相手が2人います。AIどうしの会話を読んでみましょう。"
    _, body, url = tn.talk_push("end", [notice(kind="end"), notice(kind="end", proposal_id="p2")])
    assert (body, url) == (
        "2人との会話が終わりました。会話の全体とAIの感想を読んでみましょう。",
        "/proposals",
    )


def test_undelivered_notices_are_released_for_the_next_run() -> None:
    lost = [notice(), notice(proposal_id="p2")]
    pushed = notice(
        proposal_id="p3",
        recipient_id="u2",
        email="down@example.com",
        push_tokens=("ExponentPushToken[ok]",),
    )
    gone = notice(
        kind="end",
        proposal_id="p4",
        recipient_id="u3",
        email_enabled=False,
        push_tokens=("ExponentPushToken[gone]",),
    )
    source = FakeSource([*lost, pushed, gone])
    push = FakePush(unregistered={"ExponentPushToken[gone]"})

    report = tn.run_talk_notifications(source, FailingNotifier(), SITE, push=push)

    # メールが届かなくてもプッシュ通知が届いたら戻さない。どれも届かなかったら、まとめた分を全部戻す
    assert source.released == [*lost, gone]
    assert (report.mails, report.pushed, report.push_failed, report.failed) == (0, 1, 1, 2)
    assert source.deleted_tokens == ["ExponentPushToken[gone]"]


def test_a_failed_release_does_not_stop_the_rest() -> None:
    source = FakeSource([notice(), notice(recipient_id="u2", proposal_id="p2")], fail_release=True)
    report = tn.run_talk_notifications(source, FailingNotifier(), SITE)
    assert report.failed == 2


def test_progress_push_is_sent_once_a_day_only_when_push_is_used() -> None:
    source = FakeSource(progress_pushes=[progress()])
    tn.run_talk_notifications(source, ConsoleNotifier(), SITE)
    # プッシュ通知を使わないときは取り出さない（送らない分を、送ったと記録しないため）
    assert source.progress_claims == []

    push = FakePush()
    report = tn.run_talk_notifications(source, ConsoleNotifier(), SITE, push=push)
    assert source.progress_claims == [tn.LIMIT_PER_RUN]
    ((message,),) = [push.sent]
    assert (message.title, message.url) == ("AIどうしの会話が進んでいます", "/proposals/p1")
    assert message.body == "お相手とのAIどうしの会話に、今日の発言が届いています。"
    assert (report.progress, report.pushed, report.progress_failed) == (1, 1, 0)


def test_progress_push_for_several_talks_opens_the_list_and_is_released_when_lost() -> None:
    title, body, url = tn.progress_push(progress(talks=3))
    assert (title, url) == ("AIどうしの会話が進んでいます", "/proposals")
    assert body == "3人とのAIどうしの会話に、今日の発言が届いています。"

    lost = progress(push_tokens=("ExponentPushToken[busy]",))
    source = FakeSource(progress_pushes=[lost])
    report = tn.run_talk_notifications(
        source, ConsoleNotifier(), SITE, push=FakePush(failing={"ExponentPushToken[busy]"})
    )
    assert source.released_progress == [lost]
    assert (report.progress, report.progress_failed, report.push_failed) == (1, 1, 1)


def test_times_are_shown_in_japan_time() -> None:
    assert tn.format_jst("2026-11-24T21:00:00+00:00") == "11月25日（水）6:00"
    assert tn.format_jst("2026-11-29T16:00:00Z") == "11月30日（月）1:00"
    assert tn.format_jst("2026-11-25T10:05:00+09:00") == "11月25日（水）10:05"
    assert tn.format_jst(None) is None
    assert tn.format_jst("あした") is None


def test_repository_maps_the_talk_notification_functions(monkeypatch: pytest.MonkeyPatch) -> None:
    repo = SupabaseRepository("http://127.0.0.1:1", "secret")
    calls: list[tuple[str, dict[str, Any]]] = []

    def fake_rpc(fn: str, args: dict[str, Any]) -> Any:
        calls.append((fn, args))
        if fn == "claim_talk_notifications":
            return [
                {
                    "kind": "end",
                    "proposal_id": "p1",
                    "recipient_id": "u1",
                    "email": None,
                    "recipient_name": None,
                    "counterpart_name": "みなと",
                    "likes_from": "2026-11-24T21:00:00+00:00",
                    "expires_at": "2026-11-29T16:00:00+00:00",
                    "notified_at": "2026-11-24T10:00:00+00:00",
                    "email_enabled": False,
                    "push_tokens": ["ExponentPushToken[u1]"],
                }
            ]
        if fn == "claim_talk_progress_pushes":
            return [
                {
                    "recipient_id": "u1",
                    "day": "2026-11-25",
                    "proposal_id": "p1",
                    "counterpart_name": "みなと",
                    "talks": 2,
                    "pushed_at": "2026-11-25T11:00:00+00:00",
                    "push_tokens": ["ExponentPushToken[u1]"],
                }
            ]
        return None

    monkeypatch.setattr(repo, "_rpc", fake_rpc)
    (claimed,) = repo.claim_talk_notifications(200, include_push=True)
    assert claimed == notice(
        kind="end",
        email="",
        recipient_name="",
        email_enabled=False,
        push_tokens=("ExponentPushToken[u1]",),
    )
    repo.release_talk_notification(claimed)
    (pushed,) = repo.claim_talk_progress_pushes(100)
    assert pushed == progress(talks=2)
    repo.release_talk_progress_push(pushed)

    assert calls == [
        ("claim_talk_notifications", {"p_limit": 200, "p_include_push": True}),
        (
            "release_talk_notification",
            {"p_proposal_id": "p1", "p_kind": "end", "p_notified_at": "2026-11-24T10:00:00+00:00"},
        ),
        ("claim_talk_progress_pushes", {"p_limit": 100}),
        (
            "release_talk_progress_push",
            {"p_user_id": "u1", "p_day": "2026-11-25", "p_pushed_at": "2026-11-25T11:00:00+00:00"},
        ),
    ]
    repo.close()


def test_the_job_sends_talk_notices_even_when_message_notices_fail(
    monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    class Repo:
        def __init__(self, *args: Any) -> None:
            self.closed = False

        def close(self) -> None:
            self.closed = True

    ran: list[str] = []

    def failing_messages(*args: Any, **kwargs: Any) -> mn.MessageNotificationReport:
        ran.append("messages")
        raise RuntimeError("db down")

    def talks(*args: Any, **kwargs: Any) -> tn.TalkNotificationReport:
        ran.append("talks")
        return tn.TalkNotificationReport(started=1, mails=1)

    monkeypatch.setattr("sakini_worker.repository.SupabaseRepository", Repo)
    monkeypatch.setattr(mn, "run_message_notifications", failing_messages)
    monkeypatch.setattr(tn, "run_talk_notifications", talks)

    with pytest.raises(SystemExit) as exited:
        mn.main(Settings(mail_transport="console", sentry_dsn="", push_enabled=False))

    assert exited.value.code == 1
    assert ran == ["messages", "talks"]
    assert '"talks": {"started": 1' in capsys.readouterr().out
