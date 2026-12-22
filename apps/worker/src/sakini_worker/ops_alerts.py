"""運営への通知：通報の急増と、審査待ちの滞留（設計判断 66。設計書「非機能要件」）。

注意が出たメッセージ（詐欺・勧誘の対策。設計判断 79）と、AIとの会話で話す人の質問に見つかった
出るべきでない内容（設計判断 190）も、運営が確かめていなければ知らせる。

EventBridge Scheduler が1時間ごとに ECS のタスクとして起動する。

  python -m sakini_worker.ops_alerts

基準は service_settings で変えられる（初期値はオーナーの判断）。
  通報の急増：直近24時間（report_spike_window_hours）の通報が5件（report_spike_threshold）以上
  審査の滞留：24時間（review_backlog_hours）以上待っている年齢確認・写真の審査がある
同じ種類の通知は、24時間（ops_alert_cooldown_hours）送り直さない。
何をいつ送ったかは DB 関数 claim_ops_alerts が記録し、送れなかった分は記録を戻して次の回に送る。
送り先は MAIL_OPERATOR_TO。未設定なら何もしない（送った記録も付けない）。

あわせて、その日の有料会員と利用中の人の数を残す（record_daily_counts。運営の画面の推移に使う。
設計判断 91）。送り先がなくても残し、残せなくても通知は続ける。
端末と通信元の記録のうち、180日使われていないものも消す（prune_account_signals。設計判断 100）。
"""

from __future__ import annotations

import json
import logging
import sys
from dataclasses import asdict, dataclass
from datetime import datetime
from typing import Protocol
from zoneinfo import ZoneInfo

from sakini_worker.config import Settings, get_settings
from sakini_worker.notify import Notifier, build_notifier
from sakini_worker.repository import OpsAlert

logger = logging.getLogger(__name__)

JST = ZoneInfo("Asia/Tokyo")


class OpsAlertSource(Protocol):
    def claim_ops_alerts(self) -> list[OpsAlert]: ...

    def release_ops_alert(self, alert: OpsAlert) -> None: ...


class DailyCountsSink(Protocol):
    def record_daily_counts(self) -> None: ...


class AccountSignalSink(Protocol):
    def prune_account_signals(self) -> int: ...


def prune_account_signals(sink: AccountSignalSink) -> int | None:
    """端末と通信元の、長く使われていない記録を消す。失敗しても通知は止めない。消した数を返す。"""
    try:
        return sink.prune_account_signals()
    except Exception:
        logger.exception("failed to prune account signals")
        return None


def record_daily_counts(sink: DailyCountsSink) -> bool:
    """その日の数を残す。失敗しても通知は止めない（ログと Sentry で知らせる）。"""
    try:
        sink.record_daily_counts()
    except Exception:
        logger.exception("failed to record daily counts")
        return False
    return True


@dataclass
class OpsAlertReport:
    claimed: int = 0
    sent: int = 0
    failed: int = 0
    skipped: bool = False  # 送り先（MAIL_OPERATOR_TO）がないので確かめなかった


def _format_jst(value: str | None) -> str:
    if not value:
        return "不明"
    moment = datetime.fromisoformat(value).astimezone(JST)
    return f"{moment.year}年{moment.month}月{moment.day}日 {moment.hour}:{moment.minute:02d}"


def alert_mail(alert: OpsAlert, site_url: str) -> tuple[str, str]:
    """件名と本文。利用者の名前やメールアドレスは書かない（管理画面で確かめてもらう）。"""
    site = site_url.rstrip("/")
    footer = (
        "同じ通知は ops_alert_cooldown_hours（既定24時間）のあいだ送り直しません。\n\n"
        "Sakini 運営への自動の通知"
    )
    if alert.kind == "report_spike":
        counted = f"直近{alert.window_hours}時間で{alert.item_count}件"
        subject = f"【Sakini運営】通報が増えています（{counted}）"
        text = (
            f"直近{alert.window_hours}時間の通報が{alert.item_count}件になりました"
            f"（基準：{alert.threshold}件以上）。\n\n"
            "同じ人への通報が続いていないか、一斉の勧誘や荒らしがないかを、"
            "通報の一覧で確かめてください。\n"
            f"{site}/admin/reports\n\n"
            "基準は service_settings の report_spike_threshold（件数）と"
            " report_spike_window_hours（時間）で変えられます。\n"
            f"{footer}"
        )
        return subject, text
    if alert.kind == "message_caution":
        # メッセージの注意（設計判断 79）。本文はメールに書かず、管理画面で確かめる
        subject = f"【Sakini運営】注意が出たメッセージがあります（{alert.item_count}件）"
        text = (
            "お金・投資の話、番号・書類の聞き出し、対価を伴う交際の誘い、外部への誘導を含み、"
            "受け取った方に注意を出したメッセージが"
            f"{alert.item_count}件あります（最も古いもの：{_format_jst(alert.oldest_at)}）。\n\n"
            "詐欺や勧誘に当たるかを確かめ、当たるものは非表示にしてください。\n"
            f"{site}/admin/message-cautions\n\n"
            f"{footer}"
        )
        return subject, text
    if alert.kind == "ai_chat_flag":
        # AIとの会話で、話す人の質問に出るべきでない内容が見つかった（設計判断 190）。
        # 抜き書きはメールに書かず、管理画面で確かめる
        subject = f"【Sakini運営】AIとの会話で確かめてほしい質問があります（{alert.item_count}件）"
        text = (
            "提案のお相手のAIに話しかけた方の質問に、勧誘・差別・性的な内容・攻撃的な言い方・"
            "18歳未満の疑い・勧誘の前ぶれのどれかが見つかったものが"
            f"{alert.item_count}件あります（最も古いもの：{_format_jst(alert.oldest_at)}）。\n\n"
            "内容を確かめ、必要なら利用停止などの対応をしてください。"
            "この質問とAIの返事は、話しかけられたAIの持ち主には見せていません"
            "（勧誘の前ぶれだけは見せています）。\n"
            f"{site}/admin/ai-chat-flags\n\n"
            f"{footer}"
        )
        return subject, text
    subject = f"【Sakini運営】審査が{alert.threshold}時間以上待っています（{alert.item_count}件）"
    text = (
        f"{alert.threshold}時間以上待っている審査があります。\n\n"
        f"年齢確認：{alert.age_count}件\n"
        f"写真：{alert.photo_count}件\n"
        f"最も古い申請：{_format_jst(alert.oldest_at)}\n\n"
        f"{site}/admin/age-verifications\n"
        f"{site}/admin/photos\n\n"
        "基準は service_settings の review_backlog_hours（時間）で変えられます。\n"
        f"{footer}"
    )
    return subject, text


def run_ops_alerts(
    source: OpsAlertSource, notifier: Notifier, operator_to: str, site_url: str
) -> OpsAlertReport:
    report = OpsAlertReport()
    if not operator_to:
        # 送り先がないのに記録だけ付けると、設定したあとの最初の通知が1日遅れる
        report.skipped = True
        return report
    alerts = source.claim_ops_alerts()
    report.claimed = len(alerts)
    for alert in alerts:
        subject, text = alert_mail(alert, site_url)
        if notifier.send(operator_to, subject, text):
            report.sent += 1
            continue
        report.failed += 1
        try:
            source.release_ops_alert(alert)
        except Exception:
            logger.exception("failed to release an ops alert (%s)", alert.kind)
    return report


def main(settings: Settings | None = None) -> None:
    import sentry_sdk

    from sakini_worker.observability import configure_logging, init_sentry
    from sakini_worker.repository import SupabaseRepository

    configure_logging()
    settings = settings or get_settings()
    init_sentry(settings, "ops-alerts")
    repo = SupabaseRepository(
        settings.supabase_url, settings.supabase_secret_key, settings.request_timeout_seconds
    )
    try:
        record_daily_counts(repo)
        prune_account_signals(repo)
        report = run_ops_alerts(
            repo, build_notifier(settings), settings.mail_operator_to, settings.site_url
        )
    except Exception:
        logger.exception("ops alerts failed")
        sentry_sdk.flush()
        sys.exit(1)
    finally:
        repo.close()
    line = json.dumps(asdict(report), ensure_ascii=False)
    logger.info("ops alerts finished: %s", line)
    print(line)
    if report.skipped:
        logger.warning("MAIL_OPERATOR_TO is not set; ops alerts were not checked")
    if report.failed:
        # 運営へのメールが届かないときは、Sentry から気づけるようにする
        sentry_sdk.capture_message(f"ops alerts: {report.failed} mails failed", level="error")
    sentry_sdk.flush()


if __name__ == "__main__":
    main()
