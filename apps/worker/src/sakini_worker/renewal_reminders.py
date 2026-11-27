"""3・6・12か月のプランの更新の前のお知らせ（Notion #97。オーナーの判断 2026-11-27。設計判断 133）。

EventBridge Scheduler が毎日（朝）に ECS のタスクとして起動する。

  python -m sakini_worker.renewal_reminders

更新日の7日前から、3・6・12か月のプランの有料会員に1回だけ、
更新日・お支払いの額・解約の方法をメールで知らせる
（その日に送れなかった人には、更新日の前まで次の回で送る）。
誰に送るかと、送った更新日の記録は DB 関数 claim_renewal_reminders が決める
（月額のプラン・解約の予約済み・支払いの再試行中・退会・利用停止の人には送らない）。
請求の知らせなので、メールの通知をオフにしている人にも送る。
送れなかった分は記録を戻し、次の回にもう一度送る。メールアドレスと宛先はログに出さない。
額は @sakini/shared の料金の一覧から書き出した membership_plans.json を使う。
"""

from __future__ import annotations

import json
import logging
import sys
from dataclasses import asdict, dataclass
from datetime import datetime
from functools import lru_cache
from importlib import resources
from typing import Protocol
from zoneinfo import ZoneInfo

from sakini_worker.config import Settings, get_settings
from sakini_worker.notify import Notifier, build_notifier
from sakini_worker.repository import RenewalReminder

logger = logging.getLogger(__name__)

# 更新日まで、この日数以内の人に知らせる
WITHIN_DAYS = 7
# 1回に送る数の上限（残りは次の回に送る）
LIMIT_PER_RUN = 500
JST = ZoneInfo("Asia/Tokyo")


class RenewalReminderSource(Protocol):
    def claim_renewal_reminders(self, within_days: int, limit: int) -> list[RenewalReminder]: ...

    def release_renewal_reminder(self, item: RenewalReminder) -> None: ...


@dataclass
class RenewalReminderReport:
    claimed: int = 0
    sent: int = 0
    failed: int = 0  # 送れず、次の回に回した数


@lru_cache
def plan_totals() -> dict[int, int]:
    """プランの期間（か月）→ 1回に払う額（円・税込み）。

    packages/shared の料金の一覧から書き出したもの。

    更新するときは `pnpm --filter @sakini/shared export:membership-plans` を実行する。
    """
    text = resources.files("sakini_worker").joinpath("membership_plans.json").read_text("utf-8")
    return {int(plan["months"]): int(plan["total_yen"]) for plan in json.loads(text)["plans"]}


def _yen(amount: int) -> str:
    return f"{amount:,}円"


def _jst_date(value: str) -> str:
    moment = datetime.fromisoformat(value.replace("Z", "+00:00")).astimezone(JST)
    return f"{moment.year}年{moment.month}月{moment.day}日"


def renewal_mail(item: RenewalReminder, site_url: str) -> tuple[str, str]:
    """件名と本文。プランの期間・更新日・額と、解約の方法を書く。

    解約の方法は、申し込んだところ（Web か Google Play）で変える。
    """
    site = site_url.rstrip("/")
    plan = f"{item.plan_months}か月プラン"
    renews_on = _jst_date(item.current_period_end)
    total = plan_totals().get(item.plan_months)
    amount = (
        f"{item.plan_months}か月分の {_yen(total)}（税込）"
        if total is not None
        else f"{item.plan_months}か月分"
    )
    if item.provider == "google_play":
        how_to_cancel = (
            "アプリ（Google Play）でお申し込みいただいたので、"
            "Google Play ストアの「定期購入」から解約できます。"
        )
    else:
        how_to_cancel = f"マイページの「お支払い・解約の管理」から解約できます。\n{site}/mypage"
    subject = f"【Sakini】有料会員（{plan}）の更新のお知らせ"
    text = (
        "いつも Sakini をご利用いただき、ありがとうございます。\n\n"
        f"有料会員（{plan}）は、{renews_on}に自動で更新され、{amount}をお支払いいただきます。\n"
        "続けてご利用になる場合は、お手続きはいりません。\n\n"
        "更新しない場合は、更新日より前に解約してください。"
        "解約した後も、お支払い済みの期間の終わりまでご利用いただけます。\n"
        f"{how_to_cancel}\n\n"
        "友だち紹介の値引きがあるときは、値引きの後の額をお支払いいただきます。\n"
        "このお知らせは、3・6・12か月のプランの更新の前にお送りしています。\n\n"
        "Sakini"
    )
    return subject, text


def run_renewal_reminders(
    source: RenewalReminderSource,
    notifier: Notifier,
    site_url: str,
    within_days: int = WITHIN_DAYS,
    limit: int = LIMIT_PER_RUN,
) -> RenewalReminderReport:
    report = RenewalReminderReport()
    items = source.claim_renewal_reminders(within_days, limit)
    report.claimed = len(items)
    for item in items:
        subject, text = renewal_mail(item, site_url)
        if notifier.send(item.email, subject, text):
            report.sent += 1
            continue
        report.failed += 1
        try:
            source.release_renewal_reminder(item)
        except Exception:
            logger.exception("failed to release a renewal reminder")
    return report


def main(settings: Settings | None = None) -> None:
    import sentry_sdk

    from sakini_worker.observability import configure_logging, init_sentry
    from sakini_worker.repository import SupabaseRepository

    configure_logging()
    settings = settings or get_settings()
    init_sentry(settings, "renewal-reminders")
    repo = SupabaseRepository(
        settings.supabase_url, settings.supabase_secret_key, settings.request_timeout_seconds
    )
    try:
        report = run_renewal_reminders(repo, build_notifier(settings), settings.site_url)
    except Exception:
        logger.exception("renewal reminders failed")
        sentry_sdk.flush()
        sys.exit(1)
    finally:
        repo.close()
    line = json.dumps(asdict(report), ensure_ascii=False)
    logger.info("renewal reminders finished: %s", line)
    print(line)
    if report.failed:
        sentry_sdk.capture_message(
            f"renewal reminders: {report.failed} mails failed", level="warning"
        )
    sentry_sdk.flush()


if __name__ == "__main__":
    main()
