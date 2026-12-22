"""iPhone への通知（Web のプッシュ通知。設計判断 252）。通信は偽物に差し替える。"""

from __future__ import annotations

import base64
import json
import logging

import httpx
import pytest
from cryptography.hazmat.primitives.asymmetric import ec
from cryptography.hazmat.primitives.asymmetric.utils import encode_dss_signature
from cryptography.hazmat.primitives.hashes import SHA256

from sakini_worker.config import Settings
from sakini_worker.push import PushMessage, PushResult, SplitPushSender, build_push_sender
from sakini_worker.web_push import (
    WebPushSender,
    encrypt_payload,
    load_private_key,
    parse_web_push_token,
    public_key_bytes,
    vapid_authorization,
)

# RFC 8291 の付録 A の例（公開されている試験用の値）
SENDER_PRIVATE = "yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw"
P256DH = "BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4"
AUTH = "BTBZMqHH6r4Tts7J_aSIgg"
SALT = "DGv6ra1nlYgDCS1FRnbzlw"
BODY = (
    "DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6Tlz"
    "AC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN"
)
ENDPOINT = "https://web.push.apple.com/QExample"
TOKEN = f"webpush:{P256DH}:{AUTH}:{ENDPOINT}"


def decode(value: str) -> bytes:
    return base64.urlsafe_b64decode(value + "=" * (-len(value) % 4))


def message(to: str = TOKEN) -> PushMessage:
    return PushMessage(to=to, title="題", body="本文", url="/home")


def sender(status: int) -> tuple[WebPushSender, list[httpx.Request]]:
    requests: list[httpx.Request] = []

    def handler(request: httpx.Request) -> httpx.Response:
        requests.append(request)
        return httpx.Response(status)

    client = httpx.Client(transport=httpx.MockTransport(handler))
    return WebPushSender(SENDER_PRIVATE, "https://example.com", client=client), requests


def test_matches_the_example_of_rfc_8291() -> None:
    encrypted = encrypt_payload(
        b"When I grow up, I want to be a watermelon",
        P256DH,
        AUTH,
        salt=decode(SALT),
        sender=load_private_key(SENDER_PRIVATE),
    )
    assert encrypted == decode(BODY)


def test_the_signature_can_be_verified_with_the_public_key() -> None:
    key = load_private_key(SENDER_PRIVATE)
    header = vapid_authorization(ENDPOINT, key, "https://example.com", now=1000)
    token, public = header.removeprefix("vapid t=").split(", k=")
    unsigned, signature = token.rsplit(".", 1)
    assert json.loads(decode(unsigned.split(".")[1])) == {
        "aud": "https://web.push.apple.com",
        "exp": 1000 + 12 * 60 * 60,
        "sub": "https://example.com",
    }
    assert decode(public) == public_key_bytes(key)
    raw = decode(signature)
    der = encode_dss_signature(int.from_bytes(raw[:32], "big"), int.from_bytes(raw[32:], "big"))
    key.public_key().verify(der, unsigned.encode(), ec.ECDSA(SHA256()))


@pytest.mark.parametrize(
    "endpoint",
    [
        "http://web.push.apple.com/a",
        "https://push.apple.com.example.com/a",
        "https://user@web.push.apple.com/a",
        "https://web.push.apple.com:8443/a",
        "https://169.254.169.254/a",
    ],
)
def test_only_apple_is_accepted_as_a_destination(endpoint: str) -> None:
    token = f"webpush:{P256DH}:{AUTH}:{endpoint}"
    assert parse_web_push_token(token) is None
    push, requests = sender(201)
    assert push.send([message(token)]).failed == 1
    assert requests == []


def test_sends_encrypted_content() -> None:
    push, requests = sender(201)
    assert push.send([message()]) == PushResult(sent=1)
    request = requests[0]
    assert str(request.url) == ENDPOINT
    assert request.headers["content-encoding"] == "aes128gcm"
    assert request.headers["ttl"] == "86400"
    assert "本文".encode() not in request.content


@pytest.mark.parametrize("status", [404, 410])
def test_expired_destinations_are_returned(status: int) -> None:
    push, _ = sender(status)
    assert push.send([message()]) == PushResult(failed=1, unregistered=[TOKEN])


def test_other_failures_are_counted_without_logging_the_destination(
    caplog: pytest.LogCaptureFixture,
) -> None:
    push, _ = sender(403)
    with caplog.at_level(logging.WARNING):
        assert push.send([message()]) == PushResult(failed=1)
    assert "403" in caplog.text
    assert "QExample" not in caplog.text


class Recorder:
    def __init__(self) -> None:
        self.sent: list[str] = []

    def send(self, messages: list[PushMessage]) -> PushResult:
        self.sent.extend(m.to for m in messages)
        return PushResult(sent=len(messages))


def test_destinations_are_split_by_kind() -> None:
    app, web = Recorder(), Recorder()
    result = SplitPushSender(app, web).send([message("ExponentPushToken[a]"), message()])
    assert (result.sent, app.sent, web.sent) == (2, ["ExponentPushToken[a]"], [TOKEN])
    # 使っていない送り方の宛先には、何もしない
    assert SplitPushSender(None, web).send([message("ExponentPushToken[a]")]) == PushResult()


def test_built_only_when_the_key_is_set() -> None:
    assert build_push_sender(Settings(_env_file=None)) is None
    assert build_push_sender(Settings(_env_file=None, vapid_private_key=SENDER_PRIVATE)) is not None
    # 鍵の形が違っても、起動は止めない
    assert build_push_sender(Settings(_env_file=None, vapid_private_key="short")) is None
