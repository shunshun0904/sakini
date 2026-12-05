"""AI どうしの数晩の会話の知らせ（設計判断 197）。

10分ごとのジョブ（message_notifications）から動かす。

  * 始まり（start）：AIマッチングの最初の発言が見えたとき。メールとプッシュ通知
  * 終わり（end）：最後の発言が見えたとき（いいねしてお相手の返事を待っている人にも）。
    メールとプッシュ通知
  * 途中（progress）：その日の19時より後に、途中の会話で新しい発言が見えた人に、1日1通まで。
    プッシュ通知だけ

誰に知らせるかと、知らせた記録は DB 関数 claim_talk_notifications・claim_talk_progress_pushes が
決める（通知を止めた人・利用停止の人・ブロックしている相手の分は取り出さない。本マッチングに
なった会話と、ブロック・利用停止や退会・不適切な内容で止めた会話の終わりは知らせない）。
同じ回に同じ人へ届く同じ種類の知らせは、1通にまとめる。お相手の名前は書かない（メールや通知は、
ほかの人に見られることがあるため。設計判断 21）。メールもプッシュ通知も届けられなかった分は
記録を戻し、次の回にもう一度送る。メールアドレスと宛先はログに出さない。
"""

from __future__ import annotations

import logging
from collections.abc import Sequence
from dataclasses import dataclass
from datetime import datetime
from typing import Protocol
from zoneinfo import ZoneInfo

from sakini_worker.notify import Notifier
from sakini_worker.push import PushMessage, PushSender
from sakini_worker.repository import TalkNotification, TalkProgressPush

logger = logging.getLogger(__name__)

JST = ZoneInfo("Asia/Tokyo")
# 1回に取り出す数の上限（始まりと終わりのそれぞれ。残りは次の回に送る）
LIMIT_PER_RUN = 200
WEEKDAYS = "月火水木金土日"


class TalkNotificationSource(Protocol):
    def claim_talk_notifications(
        self, limit: int, include_push: bool = False
    ) -> list[TalkNotification]: ...

    def release_talk_notification(self, item: TalkNotification) -> None: ...

    def claim_talk_progress_pushes(self, limit: int) -> list[TalkProgressPush]: ...

    def release_talk_progress_push(self, item: TalkProgressPush) -> None: ...

    def delete_push_tokens(self, tokens: list[str]) -> int: ...


@dataclass
class TalkNotificationReport:
    started: int = 0  # 始まりを知らせる提案の数
    ended: int = 0  # 終わりを知らせる提案の数
    mails: int = 0  # 送ったメール（1人に同じ回の同じ種類をまとめた数）
    pushed: int = 0  # プッシュ通知（端末ごと。途中の知らせを含む）
    push_failed: int = 0
    failed: int = 0  # メールもプッシュ通知も届けられず、次の回に回した数（まとめた数）
    progress: int = 0  # 途中をプッシュ通知で知らせる人の数
    progress_failed: int = 0  # 途中のプッシュ通知を届けられず、次の回に回した人の数


def format_jst(value: str | None) -> str | None:
    """DB の時刻を「12月7日（月）6:00」の形にする（日本時間）。読めなければ None。"""
    if not value:
        return None
    try:
        at = datetime.fromisoformat(value).astimezone(JST)
    except ValueError:
        return None
    return f"{at.month}月{at.day}日（{WEEKDAYS[at.weekday()]}）{at.hour}:{at.minute:02d}"


def _same_time(values: Sequence[str | None]) -> str | None:
    """どれも同じ時刻なら、その表示。違う・読めないときは None（日時は画面で見てもらう）。"""
    shown = {format_jst(v) for v in values}
    return shown.pop() if len(shown) == 1 else None


def _link(items: Sequence[TalkNotification | TalkProgressPush], talks: int) -> str:
    """1件ならその AIマッチングの画面、2件以上なら一覧（アプリの中の行き先と同じ形）。"""
    return f"/proposals/{items[0].proposal_id}" if talks == 1 else "/proposals"


def talk_mail(kind: str, items: Sequence[TalkNotification], site_url: str) -> tuple[str, str]:
    """件名と本文。お相手の名前と会話の中身は書かない。"""
    site = site_url.rstrip("/")
    count = len(items)
    greeting = f"{items[0].recipient_name}さん" if items[0].recipient_name else "こんにちは"
    if kind == "start":
        subject = "【Sakini】AIマッチングしました"
        lead = (
            "AIマッチングしました。"
            if count == 1
            else f"AIマッチングしました（お相手 {count}人）。"
        )
        likes_from = _same_time([i.likes_from for i in items])
        likes = (
            f"「いいね」は{likes_from}からできます。"
            if likes_from
            else "「いいね」は会話の途中からできます（日時はAIマッチングの画面に出ます）。"
        )
        body = (
            f"{lead}あなたのAIとお相手のAIが、これから数日かけて話します。\n"
            "AIどうしの会話は、毎日少しずつ届きます。読んで気になったら「いいね」しましょう。\n"
            f"{likes}お互いに「いいね」すると本マッチングです。"
        )
    else:
        subject = "【Sakini】AIどうしの会話が終わりました"
        lead = (
            "AIマッチングしたお相手との、AIどうしの会話が終わりました。"
            if count == 1
            else f"AIマッチングしたお相手 {count}人との、AIどうしの会話が終わりました。"
        )
        expires_at = _same_time([i.expires_at for i in items])
        deadline = (
            f"期限（{expires_at}）までに"
            if expires_at
            else "期限（AIマッチングの画面に出ます）までに"
        )
        body = (
            f"{lead}\n"
            "会話の全体と「AIの感想」を読めます。まだ返事をしていなければ、"
            f"{deadline}「いいね」か「見送る」を選びましょう。\n"
            "お互いに「いいね」すると本マッチングです。"
        )
    text = (
        f"{greeting}\n\n"
        f"{body}\n\n"
        f"{site}{_link(items, count)}\n\n"
        f"メールの通知は設定から止められます：{site}/settings\n\n"
        "Sakini"
    )
    return subject, text


def talk_push(kind: str, items: Sequence[TalkNotification]) -> tuple[str, str, str]:
    """プッシュ通知の題・本文・アプリの中の行き先。お相手の名前は書かない。"""
    count = len(items)
    if kind == "start":
        title = "AIマッチングしました"
        body = (
            "あなたのAIとお相手のAIが話し始めました。会話を読んでみましょう。"
            if count == 1
            else f"AIマッチングしたお相手が{count}人います。AIどうしの会話を読んでみましょう。"
        )
    else:
        title = "AIどうしの会話が終わりました"
        body = (
            "会話の全体とAIの感想を読んで、本マッチングするか決めましょう。"
            if count == 1
            else f"{count}人との会話が終わりました。会話の全体とAIの感想を読んでみましょう。"
        )
    return title, body, _link(items, count)


def progress_push(item: TalkProgressPush) -> tuple[str, str, str]:
    """会話の途中のプッシュ通知（1日1通）。お相手の名前は書かない。"""
    body = (
        "お相手とのAIどうしの会話に、今日の発言が届いています。"
        if item.talks == 1
        else f"{item.talks}人とのAIどうしの会話に、今日の発言が届いています。"
    )
    return "AIどうしの会話が進んでいます", body, _link([item], item.talks)


def _send_push(
    push: PushSender,
    source: TalkNotificationSource,
    tokens: Sequence[str],
    content: tuple[str, str, str],
) -> tuple[int, int]:
    title, body, url = content
    result = push.send([PushMessage(to=t, title=title, body=body, url=url) for t in tokens])
    if result.unregistered:
        try:
            source.delete_push_tokens(result.unregistered)
        except Exception:
            logger.exception("failed to delete unregistered push tokens")
    return result.sent, result.failed


def run_talk_notifications(
    source: TalkNotificationSource,
    notifier: Notifier,
    site_url: str,
    limit: int = LIMIT_PER_RUN,
    push: PushSender | None = None,
) -> TalkNotificationReport:
    report = TalkNotificationReport()
    items = source.claim_talk_notifications(limit, include_push=push is not None)
    report.started = sum(1 for i in items if i.kind == "start")
    report.ended = sum(1 for i in items if i.kind == "end")

    # 同じ人への同じ種類の知らせを1通にまとめる（取り出した順のまま）
    groups: dict[tuple[str, str], list[TalkNotification]] = {}
    for item in items:
        groups.setdefault((item.recipient_id, item.kind), []).append(item)

    for (_, kind), group in groups.items():
        delivered = False
        first = group[0]
        if first.email_enabled and first.email:
            subject, text = talk_mail(kind, group, site_url)
            if notifier.send(first.email, subject, text):
                report.mails += 1
                delivered = True
        if push is not None and first.push_tokens:
            sent, failed = _send_push(push, source, first.push_tokens, talk_push(kind, group))
            report.pushed += sent
            report.push_failed += failed
            delivered = delivered or sent > 0
        if delivered:
            continue
        report.failed += 1
        for item in group:
            try:
                source.release_talk_notification(item)
            except Exception:
                logger.exception(
                    "failed to release a talk notification (proposal %s)", item.proposal_id
                )

    # 途中の知らせはプッシュ通知だけ。使わないときは取り出さない（送らない分を記録しないため）
    if push is None:
        return report
    for progress in source.claim_talk_progress_pushes(limit):
        report.progress += 1
        sent, failed = _send_push(push, source, progress.push_tokens, progress_push(progress))
        report.pushed += sent
        report.push_failed += failed
        if sent:
            continue
        report.progress_failed += 1
        try:
            source.release_talk_progress_push(progress)
        except Exception:
            logger.exception("failed to release a talk progress push")
    return report
