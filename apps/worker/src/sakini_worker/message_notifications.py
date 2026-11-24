"""未読のメッセージをメールで知らせる。

EventBridge Scheduler が10分ごとに ECS のタスクとして起動する。

  python -m sakini_worker.message_notifications

新しいメッセージを15分読まなかった人に、メールで1回知らせる。
同じお相手からは、読むまで次のメールを送らない（設計判断 64）。
誰に送るかと、知らせた時刻の記録は DB 関数 claim_message_notifications が決める
（メールの通知がオフの人、利用停止の人、ブロックしている相手には送らない）。
送れなかった分は記録を戻し、次の回にもう一度送る。メールアドレスはログに出さない。
"""

from __future__ import annotations

import json
import logging
import sys
from dataclasses import asdict, dataclass
from typing import Protocol

from sakini_worker.config import Settings, get_settings
from sakini_worker.notify import Notifier, build_notifier
from sakini_worker.repository import MessageNotification

logger = logging.getLogger(__name__)

# 読まないまま、この時間がたったら知らせる
DELAY_MINUTES = 15
# 1回に送る数の上限（残りは次の回に送る）
LIMIT_PER_RUN = 200


class MessageNotificationSource(Protocol):
    def claim_message_notifications(
        self, delay_minutes: int, limit: int
    ) -> list[MessageNotification]: ...

    def release_message_notification(self, item: MessageNotification) -> None: ...


@dataclass
class MessageNotificationReport:
    claimed: int = 0
    sent: int = 0
    failed: int = 0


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


def run_message_notifications(
    source: MessageNotificationSource,
    notifier: Notifier,
    site_url: str,
    delay_minutes: int = DELAY_MINUTES,
    limit: int = LIMIT_PER_RUN,
) -> MessageNotificationReport:
    report = MessageNotificationReport()
    items = source.claim_message_notifications(delay_minutes, limit)
    report.claimed = len(items)
    for item in items:
        subject, text = message_mail(item, site_url)
        if notifier.send(item.email, subject, text):
            report.sent += 1
            continue
        report.failed += 1
        try:
            source.release_message_notification(item)
        except Exception:
            logger.exception("failed to release a message notification (match %s)", item.match_id)
    return report


def main(settings: Settings | None = None) -> None:
    import sentry_sdk

    from sakini_worker.observability import init_sentry
    from sakini_worker.repository import SupabaseRepository

    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s %(message)s")
    settings = settings or get_settings()
    init_sentry(settings, "message-notifications")
    repo = SupabaseRepository(
        settings.supabase_url, settings.supabase_secret_key, settings.request_timeout_seconds
    )
    try:
        report = run_message_notifications(repo, build_notifier(settings), settings.site_url)
    except Exception:
        logger.exception("message notifications failed")
        sentry_sdk.flush()
        sys.exit(1)
    finally:
        repo.close()
    line = json.dumps(asdict(report), ensure_ascii=False)
    logger.info("message notifications finished: %s", line)
    print(line)
    if report.failed:
        sentry_sdk.capture_message(
            f"message notifications: {report.failed} mails failed", level="warning"
        )
    sentry_sdk.flush()


if __name__ == "__main__":
    main()
