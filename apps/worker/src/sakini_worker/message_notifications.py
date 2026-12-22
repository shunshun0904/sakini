"""未読のメッセージをメールで知らせる。

EventBridge Scheduler が10分ごとに ECS のタスクとして起動する。

  python -m sakini_worker.message_notifications

新しいメッセージを15分読まなかった人に、メールで1回知らせる。
同じお相手からは、読むまで次のメールを送らない（設計判断 64）。
誰に送るかと、知らせた時刻の記録は DB 関数 claim_message_notifications が決める
（メールの通知がオフの人、利用停止の人、ブロックしている相手には送らない）。
アプリのプッシュ通知を使うとき（PUSH_ENABLED）は、プッシュ通知をオンにしている人の端末にも送る
（メールを止めていても、プッシュ通知がオンなら知らせる。設計判断 102）。
プッシュ通知は、ふだんはメッセージを送った直後に画面の API がすぐ送る（設計判断 178）。
ここで送るのは、すぐには送れなかった分と、前の版のアプリから送った分だけ。
どちらで送っても、読むまで次は送らない。
どれも送れなかった分は記録を戻し、次の回にもう一度送る。メールアドレスと宛先はログに出さない。

同じ回に、AI どうしの数晩の会話の知らせ（AIマッチングの始まり・会話の終わり・途中のプッシュ通知。
talk_notifications、設計判断 197）と、取りこぼしを防ぐお知らせ（返事の期限の前・登録の途中・
しばらく開いていない。reminders、設計判断 244）も送る。どれかが失敗しても、ほかは送る。
"""

from __future__ import annotations

import json
import logging
import sys
from dataclasses import asdict, dataclass
from typing import Protocol

from sakini_worker.config import Settings, get_settings
from sakini_worker.notify import Notifier, build_notifier
from sakini_worker.push import PushMessage, PushSender, build_push_sender
from sakini_worker.repository import MessageNotification

logger = logging.getLogger(__name__)

# 読まないまま、この時間がたったら知らせる
DELAY_MINUTES = 15
# 1回に送る数の上限（残りは次の回に送る）
LIMIT_PER_RUN = 200


class MessageNotificationSource(Protocol):
    def claim_message_notifications(
        self, delay_minutes: int, limit: int, include_push: bool = False
    ) -> list[MessageNotification]: ...

    def release_message_notification(self, item: MessageNotification) -> None: ...

    def delete_push_tokens(self, tokens: list[str]) -> int: ...


@dataclass
class MessageNotificationReport:
    claimed: int = 0
    sent: int = 0  # メール
    failed: int = 0  # メールもプッシュ通知も届けられず、次の回に回した数
    pushed: int = 0  # プッシュ通知（端末ごと）
    push_failed: int = 0


def message_mail(item: MessageNotification, site_url: str) -> tuple[str, str]:
    """件名と本文。お相手の名前と未読の数だけを書き、メッセージの中身は書かない。"""
    site = site_url.rstrip("/")
    counterpart = f"{item.counterpart_name}さん" if item.counterpart_name else "お相手"
    greeting = f"{item.recipient_name}さん" if item.recipient_name else "こんにちは"
    subject = f"【Sakini】{counterpart}からメッセージが届いています"
    text = (
        f"{greeting}\n\n"
        f"本マッチングした{counterpart}から、新しいメッセージが届いています"
        f"（未読 {item.unread_count}件）。\n\n"
        f"{site}/messages/{item.match_id}\n\n"
        "読むまで、同じお相手からのメッセージは改めてお知らせしません。\n"
        f"メールの通知は設定から止められます：{site}/settings\n\n"
        "Sakini"
    )
    return subject, text


def message_push(item: MessageNotification) -> tuple[str, str, str]:
    """プッシュ通知の題・本文・アプリの中の行き先。お相手の名前と未読の数だけ（中身は書かない）。"""
    counterpart = f"{item.counterpart_name}さん" if item.counterpart_name else "お相手"
    return (
        f"{counterpart}からメッセージ",
        f"新しいメッセージが届いています（未読 {item.unread_count}件）。",
        f"/messages/{item.match_id}",
    )


def _push_item(
    push: PushSender, source: MessageNotificationSource, item: MessageNotification
) -> tuple[int, int]:
    title, body, url = message_push(item)
    messages = [PushMessage(to=t, title=title, body=body, url=url) for t in item.push_tokens]
    result = push.send(messages)
    if result.unregistered:
        try:
            source.delete_push_tokens(result.unregistered)
        except Exception:
            logger.exception("failed to delete unregistered push tokens")
    return result.sent, result.failed


def run_message_notifications(
    source: MessageNotificationSource,
    notifier: Notifier,
    site_url: str,
    delay_minutes: int = DELAY_MINUTES,
    limit: int = LIMIT_PER_RUN,
    push: PushSender | None = None,
) -> MessageNotificationReport:
    report = MessageNotificationReport()
    items = source.claim_message_notifications(delay_minutes, limit, include_push=push is not None)
    report.claimed = len(items)
    for item in items:
        delivered = False
        if item.email_enabled:
            subject, text = message_mail(item, site_url)
            if notifier.send(item.email, subject, text):
                report.sent += 1
                delivered = True
        if push is not None and item.push_tokens:
            sent, failed = _push_item(push, source, item)
            report.pushed += sent
            report.push_failed += failed
            delivered = delivered or sent > 0
        if delivered:
            continue
        report.failed += 1
        try:
            source.release_message_notification(item)
        except Exception:
            logger.exception("failed to release a message notification (match %s)", item.match_id)
    return report


def main(settings: Settings | None = None) -> None:
    import sentry_sdk

    from sakini_worker.observability import configure_logging, init_sentry
    from sakini_worker.reminders import ReminderReport, run_reminders
    from sakini_worker.repository import SupabaseRepository
    from sakini_worker.talk_notifications import TalkNotificationReport, run_talk_notifications

    configure_logging()
    settings = settings or get_settings()
    init_sentry(settings, "message-notifications")
    repo = SupabaseRepository(
        settings.supabase_url, settings.supabase_secret_key, settings.request_timeout_seconds
    )
    notifier = build_notifier(settings)
    push = build_push_sender(settings)
    report: MessageNotificationReport | None = None
    talk_report: TalkNotificationReport | None = None
    reminder_report: ReminderReport | None = None
    try:
        try:
            report = run_message_notifications(repo, notifier, settings.site_url, push=push)
        except Exception:
            logger.exception("message notifications failed")
        # AI どうしの会話の知らせ（設計判断 197）。メッセージの知らせが失敗しても送る
        try:
            talk_report = run_talk_notifications(repo, notifier, settings.site_url, push=push)
        except Exception:
            logger.exception("talk notifications failed")
        # 取りこぼしを防ぐお知らせ（設計判断 244）。ほかの知らせが失敗しても送る
        try:
            reminder_report = run_reminders(repo, notifier, settings.site_url, push=push)
        except Exception:
            logger.exception("reminders failed")
    finally:
        repo.close()
    if report is not None:
        line = json.dumps(asdict(report), ensure_ascii=False)
        logger.info("message notifications finished: %s", line)
        print(line)
        if report.failed:
            sentry_sdk.capture_message(
                f"message notifications: {report.failed} mails failed", level="warning"
            )
    if talk_report is not None:
        line = json.dumps({"talks": asdict(talk_report)}, ensure_ascii=False)
        logger.info("talk notifications finished: %s", line)
        print(line)
        if talk_report.failed or talk_report.progress_failed:
            sentry_sdk.capture_message(
                f"talk notifications: {talk_report.failed} notifications and "
                f"{talk_report.progress_failed} progress pushes failed",
                level="warning",
            )
    if reminder_report is not None:
        line = json.dumps({"reminders": asdict(reminder_report)}, ensure_ascii=False)
        logger.info("reminders finished: %s", line)
        print(line)
        if reminder_report.failed:
            sentry_sdk.capture_message(
                f"reminders: {reminder_report.failed} reminders failed", level="warning"
            )
    sentry_sdk.flush()
    if report is None or talk_report is None or reminder_report is None:
        sys.exit(1)


if __name__ == "__main__":
    main()
