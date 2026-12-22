"""アプリのプッシュ通知（Expo のプッシュ通知サービスへの送り方。設計判断 102）。

通信は偽物に差し替える。
"""

from __future__ import annotations

import json
from typing import Any

import httpx

from sakini_worker.config import Settings
from sakini_worker.push import (
    CHUNK_SIZE,
    EXPO_SEND_URL,
    ExpoPushSender,
    PushMessage,
    SplitPushSender,
    build_push_sender,
)


def message(n: int) -> PushMessage:
    return PushMessage(
        to=f"ExponentPushToken[t{n}]", title="AIマッチングしました", body="本文", url="/proposals"
    )


def sender(handler: Any, access_token: str = "") -> tuple[ExpoPushSender, list[httpx.Request]]:
    requests: list[httpx.Request] = []

    def record(request: httpx.Request) -> httpx.Response:
        requests.append(request)
        return handler(request)

    client = httpx.Client(transport=httpx.MockTransport(record))
    return ExpoPushSender(access_token, client=client), requests


def ok_tickets(request: httpx.Request) -> httpx.Response:
    sent = json.loads(request.content)
    return httpx.Response(200, json={"data": [{"status": "ok", "id": "r"} for _ in sent]})


def test_sends_in_chunks_of_100_to_the_expo_push_service() -> None:
    push, requests = sender(ok_tickets)

    result = push.send([message(n) for n in range(CHUNK_SIZE + 5)])

    assert (result.sent, result.failed, result.unregistered) == (CHUNK_SIZE + 5, 0, [])
    assert [len(json.loads(r.content)) for r in requests] == [CHUNK_SIZE, 5]
    first = requests[0]
    assert str(first.url) == EXPO_SEND_URL == "https://exp.host/--/api/v2/push/send"
    assert first.method == "POST"
    assert "authorization" not in first.headers
    assert json.loads(first.content)[0] == {
        "to": "ExponentPushToken[t0]",
        "title": "AIマッチングしました",
        "body": "本文",
        "data": {"url": "/proposals"},
        "sound": "default",
        "priority": "high",
        "channelId": "default",
    }


def test_sends_the_access_token_when_it_is_set() -> None:
    push, requests = sender(ok_tickets, access_token="secret-token")
    push.send([message(1)])
    assert requests[0].headers["authorization"] == "Bearer secret-token"


def test_returns_the_devices_that_are_no_longer_registered() -> None:
    def tickets(_: httpx.Request) -> httpx.Response:
        return httpx.Response(
            200,
            json={
                "data": [
                    {"status": "ok", "id": "r1"},
                    {
                        "status": "error",
                        "message": "not a registered push notification recipient",
                        "details": {"error": "DeviceNotRegistered"},
                    },
                    {
                        "status": "error",
                        "message": "too big",
                        "details": {"error": "MessageTooBig"},
                    },
                ]
            },
        )

    push, _ = sender(tickets)
    result = push.send([message(1), message(2), message(3)])

    assert (result.sent, result.failed) == (1, 2)
    assert result.unregistered == ["ExponentPushToken[t2]"]


def test_failures_are_counted_without_raising() -> None:
    def down(_: httpx.Request) -> httpx.Response:
        raise httpx.ConnectError("unreachable")

    push, _ = sender(down)
    assert push.send([message(1), message(2)]).failed == 2

    rejected, _ = sender(lambda _: httpx.Response(429, json={"errors": [{"code": "RATE"}]}))
    assert rejected.send([message(1)]).failed == 1

    errors, _ = sender(
        lambda _: httpx.Response(200, json={"errors": [{"code": "PUSH_TOO_MANY_EXPERIENCE_IDS"}]})
    )
    assert errors.send([message(1)]).failed == 1


def test_push_is_off_unless_the_setting_turns_it_on() -> None:
    assert build_push_sender(Settings(_env_file=None)) is None
    enabled = build_push_sender(Settings(_env_file=None, push_enabled=True))
    assert isinstance(enabled, SplitPushSender)
