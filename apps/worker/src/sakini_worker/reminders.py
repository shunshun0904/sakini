"""取りこぼしを防ぐお知らせ3種（Notion #158。オーナーの判断 2026-12-22。設計判断 244）。

10分ごとのジョブ（message_notifications）から動かす。

  * 期限（expiring）：AIマッチングの返事の期限まで24時間を切った。提案ごとに1回
  * 登録（signup）：登録の途中で1日以上止まっている。1人に1回だけ
  * お休み（inactive）：しばらく開いておらず、あと2日以内に毎晩のAIマッチングが休みになる。
    30日に1回まで

誰に知らせるかと、知らせた記録は DB 関数 claim_reminders が決める（通知を止めた人・
利用停止の人・ブロックしている相手の分は取り出さない。日本時間の8時から21時だけ）。
使っている・登録しているサービスの連絡にとどめ、宣伝は書かない。お相手の名前も書かない
（設計判断 21）。メールもプッシュ通知も届けられなかった分は記録を消し、次の回にもう一度送る。
メールアドレスと宛先はログに出さない。
"""

from __future__ import annotations

import logging
from dataclasses import dataclass
from typing import Protocol

from sakini_worker.notify import Notifier
from sakini_worker.push import PushMessage, PushSender
from sakini_worker.repository import Reminder
from sakini_worker.talk_notifications import format_jst

logger = logging.getLogger(__name__)

# 1回に取り出す数の上限（種類ごと。残りは次の回に送る）
LIMIT_PER_RUN = 200
# 登録の残っている手続き（DB の step → これから行うこと。順は @sakini/shared の登録の流れと同じ）
SIGNUP_STEPS = {
    "questionnaire": ("質問票", "あなたのAIの作成", "年齢確認"),
    "agent": ("あなたのAIの作成", "年齢確認"),
    "age": ("年齢確認",),
}


class ReminderSource(Protocol):
    def claim_reminders(self, limit: int, include_push: bool = False) -> list[Reminder]: ...

    def release_reminder(self, item: Reminder) -> None: ...

    def delete_push_tokens(self, tokens: list[str]) -> int: ...


@dataclass
class ReminderReport:
    expiring: int = 0  # 期限の前を知らせる人の数
    signup: int = 0  # 登録の途中の人の数
    inactive: int = 0  # しばらく開いていない人の数
    mails: int = 0
    pushed: int = 0  # プッシュ通知（端末ごと）
    push_failed: int = 0
    failed: int = 0  # メールもプッシュ通知も届けられず、次の回に回した人の数


def _path(item: Reminder) -> str:
    """行き先（Web とアプリの中で同じ形）。"""
    if item.kind == "expiring":
        return f"/proposals/{item.refs[0]}" if len(item.refs) == 1 else "/proposals"
    return "/onboarding" if item.kind == "signup" else "/home"


def reminder_mail(item: Reminder, site_url: str) -> tuple[str, str]:
    """件名と本文。お相手の名前と会話の中身は書かない。"""
    site = site_url.rstrip("/")
    due = format_jst(item.due_at)
    count = len(item.refs)
    stop = f"メールの通知は設定から止められます：{site}/settings"
    if item.kind == "expiring":
        subject = "【Sakini】返事の期限が近づいています"
        who = "お相手がいます" if count == 1 else f"お相手が{count}人います"
        when = "期限" if count == 1 else "いちばん早い期限"
        body = (
            f"AIマッチングで、まだ返事をしていない{who}。\n"
            + (f"{when}：{due}\n" if due else "")
            + "AIどうしの会話と「AIの感想」を読んで、「いいね」か「見送る」を選べます。\n"
            "期限を過ぎると、返事ができなくなります。"
        )
    elif item.kind == "signup":
        subject = "【Sakini】登録の続きから始められます"
        steps = " → ".join(SIGNUP_STEPS.get(item.step or "", SIGNUP_STEPS["questionnaire"]))
        body = (
            "登録の手続きが、途中のままになっています。\n"
            f"残っている手続き：{steps}\n"
            "これまでの回答は保存されているので、続きから始められます。\n"
            "このお知らせは、1回だけお送りしています。"
        )
        stop = f"登録をやめるとき（アカウントの削除）：{site}/account-deletion"
    else:
        subject = "【Sakini】毎晩のAIマッチングが、もうすぐお休みになります"
        body = (
            "しばらくSakiniが開かれていません。\n"
            + (f"このままだと、{due}から" if due else "このままだと、まもなく")
            + "、あなたのAIは新しいお相手と話すのをお休みします"
            "（途中の会話は最後まで続きます）。\n"
            "一度開くと、お休みにならずに続きます。休みになった後も、開けばその夜から再開します。"
        )
    greeting = f"{item.recipient_name}さん" if item.recipient_name else "こんにちは"
    text = f"{greeting}\n\n{body}\n\n{site}{_path(item)}\n\n{stop}\n\nSakini"
    return subject, text


def reminder_push(item: Reminder) -> tuple[str, str, str]:
    """プッシュ通知の題・本文・アプリの中の行き先。お相手の名前は書かない。"""
    if item.kind == "expiring":
        count = len(item.refs)
        body = (
            "まだ返事をしていないお相手がいます。"
            if count == 1
            else f"まだ返事をしていないお相手が{count}人います。"
        )
        return "返事の期限が近づいています", body, _path(item)
    if item.kind == "signup":
        return (
            "登録の続きから始められます",
            "これまでの回答は保存されています。",
            _path(item),
        )
    return (
        "毎晩のAIマッチングが、もうすぐお休みになります",
        "一度開くと、お休みにならずに続きます。",
        _path(item),
    )


def run_reminders(
    source: ReminderSource,
    notifier: Notifier,
    site_url: str,
    limit: int = LIMIT_PER_RUN,
    push: PushSender | None = None,
) -> ReminderReport:
    report = ReminderReport()
    items = source.claim_reminders(limit, include_push=push is not None)
    report.expiring = sum(1 for i in items if i.kind == "expiring")
    report.signup = sum(1 for i in items if i.kind == "signup")
    report.inactive = sum(1 for i in items if i.kind == "inactive")
    for item in items:
        delivered = False
        if item.email_enabled and item.email:
            subject, text = reminder_mail(item, site_url)
            if notifier.send(item.email, subject, text):
                report.mails += 1
                delivered = True
        if push is not None and item.push_tokens:
            title, body, url = reminder_push(item)
            result = push.send(
                [PushMessage(to=t, title=title, body=body, url=url) for t in item.push_tokens]
            )
            if result.unregistered:
                try:
                    source.delete_push_tokens(result.unregistered)
                except Exception:
                    logger.exception("failed to delete unregistered push tokens")
            report.pushed += result.sent
            report.push_failed += result.failed
            delivered = delivered or result.sent > 0
        if delivered:
            continue
        report.failed += 1
        try:
            source.release_reminder(item)
        except Exception:
            logger.exception("failed to release a reminder (%s)", item.kind)
    return report
