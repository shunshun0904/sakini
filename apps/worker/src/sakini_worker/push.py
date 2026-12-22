"""アプリのプッシュ通知（Expo のプッシュ通知サービス。設計判断 102）。
iPhone の Web への通知は web_push.py（設計判断 252）。

アプリが登録した宛先（Expo の push token）へ、Expo のプッシュ通知サービスを通して送る。
  POST https://exp.host/--/api/v2/push/send に、1回100件までの配列で送る
  （送り先と件数の上限は、Expo の公式のサーバー用 SDK（expo-server-sdk 8.0.0）と同じ）
設定 PUSH_ENABLED が true のときだけ送る（既定は false で、何も送らない）。
EXPO_ACCESS_TOKEN があれば Authorization: Bearer で付ける（Expo のプッシュ通知の安全の設定を
強めたときに要る）。届かなくなった宛先（DeviceNotRegistered）は結果で返し、呼び出し側が消す。
通知には、お相手の名前と件数だけを書く（メッセージの中身は送らない）。宛先はログに出さない。
"""

from __future__ import annotations

import logging
from collections.abc import Sequence
from dataclasses import dataclass, field
from typing import Any, Protocol

import httpx

from sakini_worker.config import Settings

logger = logging.getLogger("sakini_worker.push")

EXPO_SEND_URL = "https://exp.host/--/api/v2/push/send"
# 1回に送る数の上限（Expo の公式のサーバー用 SDK の pushNotificationChunkLimit）
CHUNK_SIZE = 100
# アプリが作る Android の通知のチャンネル（apps/mobile/src/lib/push.ts と合わせる）
ANDROID_CHANNEL_ID = "default"


@dataclass(frozen=True)
class PushMessage:
    to: str  # Expo の push token
    title: str
    body: str
    url: str  # 通知を開いたときのアプリの中の行き先（/proposals など）


@dataclass
class PushResult:
    sent: int = 0
    failed: int = 0
    # 届かなくなった宛先（アプリを消した端末など）。呼び出し側が消す
    unregistered: list[str] = field(default_factory=list)


class PushSender(Protocol):
    def send(self, messages: Sequence[PushMessage]) -> PushResult: ...


def _payload(message: PushMessage) -> dict[str, Any]:
    return {
        "to": message.to,
        "title": message.title,
        "body": message.body,
        "data": {"url": message.url},
        "sound": "default",
        "priority": "high",
        "channelId": ANDROID_CHANNEL_ID,
    }


class ExpoPushSender:
    """Expo のプッシュ通知サービスへ送る。失敗しても例外にせず、数を返す（メールと同じ扱い）。"""

    def __init__(
        self, access_token: str = "", client: httpx.Client | None = None, timeout: float = 15.0
    ) -> None:
        self._access_token = access_token
        self._client = client or httpx.Client(timeout=timeout)

    def send(self, messages: Sequence[PushMessage]) -> PushResult:
        result = PushResult()
        headers = {"Accept": "application/json", "Content-Type": "application/json"}
        if self._access_token:
            headers["Authorization"] = f"Bearer {self._access_token}"
        for start in range(0, len(messages), CHUNK_SIZE):
            chunk = list(messages[start : start + CHUNK_SIZE])
            try:
                response = self._client.post(
                    EXPO_SEND_URL, json=[_payload(m) for m in chunk], headers=headers
                )
                body = response.json() if response.status_code == 200 else {}
            except (httpx.HTTPError, ValueError) as exc:
                logger.warning("push request failed: %s", type(exc).__name__)
                result.failed += len(chunk)
                continue
            tickets = body.get("data") if isinstance(body, dict) else None
            if response.status_code != 200 or body.get("errors") or not isinstance(tickets, list):
                logger.warning("push request was rejected (status %s)", response.status_code)
                result.failed += len(chunk)
                continue
            for index, message in enumerate(chunk):
                ticket = tickets[index] if index < len(tickets) else {}
                if isinstance(ticket, dict) and ticket.get("status") == "ok":
                    result.sent += 1
                    continue
                result.failed += 1
                details = ticket.get("details") if isinstance(ticket, dict) else None
                error = details.get("error") if isinstance(details, dict) else None
                if error == "DeviceNotRegistered":
                    result.unregistered.append(message.to)
                else:
                    logger.warning("push was not accepted: %s", error or "unknown")
        return result

    def close(self) -> None:
        self._client.close()


class SplitPushSender:
    """宛先の形で送り方を分ける：アプリは Expo、iPhone の Web は Apple（設計判断 252）。

    使っていない送り方の宛先には、何もしない。
    """

    def __init__(self, app: PushSender | None, web: PushSender | None) -> None:
        self._app = app
        self._web = web

    def send(self, messages: Sequence[PushMessage]) -> PushResult:
        result = PushResult()
        web = [m for m in messages if m.to.startswith("webpush:")]
        app = [m for m in messages if not m.to.startswith("webpush:")]
        for sender, items in ((self._app, app), (self._web, web)):
            if sender is None or not items:
                continue
            part = sender.send(items)
            result.sent += part.sent
            result.failed += part.failed
            result.unregistered.extend(part.unregistered)
        return result


def build_push_sender(settings: Settings) -> PushSender | None:
    """設定でプッシュ通知を使うときだけ、送る仕組みを返す（使わないときは None）。"""
    from sakini_worker.web_push import WebPushSender

    app = ExpoPushSender(settings.expo_access_token) if settings.push_enabled else None
    web = None
    if settings.vapid_private_key.strip():
        try:
            web = WebPushSender(settings.vapid_private_key.strip(), settings.site_url)
        except ValueError:
            # 鍵の形が違っても、メールとアプリの通知は止めない
            logger.error("VAPID_PRIVATE_KEY is not valid")
    if app is None and web is None:
        return None
    return SplitPushSender(app, web)
