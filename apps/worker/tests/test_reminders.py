"""取りこぼしを防ぐお知らせ（設計判断 244）：文面・行き先・まとめ方・送れなかったときの戻し方。"""

from __future__ import annotations

from typing import Any

import pytest

from sakini_worker import reminders as rm
from sakini_worker.notify import ConsoleNotifier
from sakini_worker.repository import Reminder
from tests.test_talk_notifications import FailingNotifier, FakePush

SITE = "https://sakini.example"


def item(kind: str = "expiring", **overrides: Any) -> Reminder:
    values: dict[str, Any] = {
        "kind": kind,
        "recipient_id": "u1",
        "email": "a@example.com",
        "recipient_name": "はる",
        "refs": ("p1",) if kind == "expiring" else ("",),
        "step": "questionnaire" if kind == "signup" else None,
        "due_at": None if kind == "signup" else "2026-12-23T11:00:00+00:00",
        "notified_at": "2026-12-22T11:00:00+00:00",
    }
    values.update(overrides)
    return Reminder(**values)


class FakeSource:
    def __init__(self, items: list[Reminder], fail_release: bool = False) -> None:
        self.items = items
        self.fail_release = fail_release
        self.claims: list[tuple[int, bool]] = []
        self.released: list[Reminder] = []
        self.deleted_tokens: list[str] = []

    def claim_reminders(self, limit: int, include_push: bool = False) -> list[Reminder]:
        self.claims.append((limit, include_push))
        return self.items

    def release_reminder(self, item: Reminder) -> None:
        if self.fail_release:
            raise RuntimeError("db down")
        self.released.append(item)

    def delete_push_tokens(self, tokens: list[str]) -> int:
        self.deleted_tokens += tokens
        return len(tokens)


def test_expiring_mail_shows_the_deadline_and_links_to_the_matching() -> None:
    subject, text = rm.reminder_mail(item(), SITE + "/")
    assert subject == "【Sakini】返事の期限が近づいています"
    assert "はるさん" in text
    assert "期限：12月23日（水）20:00" in text
    assert f"{SITE}/proposals/p1\n" in text
    assert f"{SITE}/settings" in text


def test_expiring_mail_for_two_or_more_goes_to_the_list() -> None:
    _, text = rm.reminder_mail(item(refs=("p1", "p2")), SITE)
    assert "お相手が2人います" in text
    assert "いちばん早い期限：12月23日（水）20:00" in text
    assert f"{SITE}/proposals\n" in text


@pytest.mark.parametrize(
    ("step", "steps"),
    [
        ("questionnaire", "質問票 → あなたのAIの作成 → 年齢確認"),
        ("agent", "残っている手続き：あなたのAIの作成 → 年齢確認"),
        ("age", "残っている手続き：年齢確認"),
        (None, "質問票 → あなたのAIの作成 → 年齢確認"),
    ],
)
def test_signup_mail_lists_the_remaining_steps(step: str | None, steps: str) -> None:
    subject, text = rm.reminder_mail(item("signup", step=step, recipient_name=""), SITE)
    assert subject == "【Sakini】登録の続きから始められます"
    assert text.startswith("こんにちは\n")
    assert steps in text
    assert "1回だけ" in text
    assert f"{SITE}/onboarding\n" in text
    assert f"{SITE}/account-deletion" in text


def test_inactive_mail_says_when_the_matching_stops_and_how_to_keep_it() -> None:
    subject, text = rm.reminder_mail(item("inactive"), SITE)
    assert "もうすぐお休みになります" in subject
    assert "このままだと、12月23日（水）20:00から、" in text
    assert f"{SITE}/home\n" in text
    _, unknown = rm.reminder_mail(item("inactive", due_at=None), SITE)
    assert "このままだと、まもなく、" in unknown


@pytest.mark.parametrize("kind", ["expiring", "signup", "inactive"])
def test_push_has_a_title_body_and_path(kind: str) -> None:
    title, body, url = rm.reminder_push(item(kind))
    assert title and body and url.startswith("/")


def test_run_sends_mail_and_push_and_counts_by_kind() -> None:
    items = [
        item(push_tokens=("t1", "t2")),
        item("signup", recipient_id="u2"),
        item("inactive", recipient_id="u3", email_enabled=False, push_tokens=("t3",)),
    ]
    source = FakeSource(items)
    notifier = ConsoleNotifier()
    push = FakePush(unregistered={"t2"})

    report = rm.run_reminders(source, notifier, SITE, push=push)

    assert (report.expiring, report.signup, report.inactive) == (1, 1, 1)
    assert (report.mails, report.pushed, report.push_failed, report.failed) == (2, 2, 1, 0)
    assert source.claims == [(rm.LIMIT_PER_RUN, True)]
    assert source.deleted_tokens == ["t2"]
    assert source.released == []
    assert [m.to for m in push.sent] == ["t1", "t3"]


def test_undelivered_reminders_are_released_for_the_next_run() -> None:
    source = FakeSource([item(), item("signup", recipient_id="u2")])
    report = rm.run_reminders(source, FailingNotifier(), SITE)
    assert report.failed == 2
    assert source.released == source.items
    assert source.claims == [(rm.LIMIT_PER_RUN, False)]


def test_a_failed_release_does_not_stop_the_run() -> None:
    source = FakeSource([item(), item("signup", recipient_id="u2")], fail_release=True)
    assert rm.run_reminders(source, FailingNotifier(), SITE).failed == 2
