"""iPhone への通知（Web のプッシュ通知。設計判断 252）。

iPhone でホーム画面に追加した Web の宛先へ、Apple のプッシュ通知のサービスを通して1件ずつ送る。
  中身：RFC 8291（aes128gcm）で、宛先のブラウザだけが読める形にする（Apple にも読めない）
  署名：RFC 8292（VAPID）。このサーバーから送ったことを示す
画面のサーバー（apps/web/src/lib/web-push.ts）と同じ作り。
設定 VAPID_PRIVATE_KEY があるときだけ送る。
送り先は Apple のサービス（https://*.push.apple.com）だけに限る。期限の切れた宛先（404・410）は
結果で返し、呼び出し側が消す。宛先はログに出さない。
"""

from __future__ import annotations

import base64
import json
import logging
import os
import re
import struct
import time
from collections.abc import Sequence
from dataclasses import dataclass
from urllib.parse import urlsplit

import httpx
from cryptography.hazmat.primitives.asymmetric import ec
from cryptography.hazmat.primitives.asymmetric.utils import decode_dss_signature
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from cryptography.hazmat.primitives.hashes import SHA256
from cryptography.hazmat.primitives.kdf.hkdf import HKDF
from cryptography.hazmat.primitives.serialization import Encoding, PublicFormat

from sakini_worker.push import PushMessage, PushResult

logger = logging.getLogger("sakini_worker.web_push")

# 宛先の形（packages/shared/src/web-push.ts と同じ）：webpush:<公開鍵>:<認証の値>:<送り先のURL>
WEB_PUSH_PREFIX = "webpush:"
_TOKEN = re.compile(
    r"webpush:(B[A-Za-z0-9_-]{86}):([A-Za-z0-9_-]{22}):"
    r"(https://(?:[a-z0-9-]+\.)+push\.apple\.com/[\x21-\x7e]+)"
)
TTL_SECONDS = 24 * 60 * 60  # 届けるのを待ってもらう長さ（端末の電源が切れているときなど）
JWT_SECONDS = 12 * 60 * 60  # 署名の期限（決まりは24時間まで）
RECORD_SIZE = 4096


@dataclass(frozen=True)
class WebPushSubscription:
    endpoint: str
    p256dh: str
    auth: str


def parse_web_push_token(token: str) -> WebPushSubscription | None:
    match = _TOKEN.fullmatch(token)
    if match is None or len(token) > 1000:
        return None
    return WebPushSubscription(endpoint=match[3], p256dh=match[1], auth=match[2])


def _decode(value: str) -> bytes:
    return base64.urlsafe_b64decode(value + "=" * (-len(value) % 4))


def _encode(value: bytes) -> str:
    return base64.urlsafe_b64encode(value).rstrip(b"=").decode()


def load_private_key(value: str) -> ec.EllipticCurvePrivateKey:
    raw = _decode(value)
    if len(raw) != 32:
        raise ValueError("VAPID_PRIVATE_KEY の長さが正しくありません")
    return ec.derive_private_key(int.from_bytes(raw, "big"), ec.SECP256R1())


def public_key_bytes(key: ec.EllipticCurvePrivateKey) -> bytes:
    return key.public_key().public_bytes(Encoding.X962, PublicFormat.UncompressedPoint)


def _derive(key: bytes, salt: bytes, info: bytes, length: int) -> bytes:
    return HKDF(algorithm=SHA256(), length=length, salt=salt, info=info).derive(key)


def encrypt_payload(
    plaintext: bytes,
    p256dh: str,
    auth: str,
    *,
    salt: bytes | None = None,
    sender: ec.EllipticCurvePrivateKey | None = None,
) -> bytes:
    """通知の中身を、宛先のブラウザだけが読める形にする。

    salt と sender は、公式の例で確かめるときだけ渡す。
    """
    receiver = _decode(p256dh)
    sender = sender or ec.generate_private_key(ec.SECP256R1())
    salt = salt or os.urandom(16)
    sender_public = public_key_bytes(sender)
    shared = sender.exchange(
        ec.ECDH(), ec.EllipticCurvePublicKey.from_encoded_point(ec.SECP256R1(), receiver)
    )
    ikm = _derive(shared, _decode(auth), b"WebPush: info\0" + receiver + sender_public, 32)
    key = _derive(ikm, salt, b"Content-Encoding: aes128gcm\0", 16)
    nonce = _derive(ikm, salt, b"Content-Encoding: nonce\0", 12)
    header = salt + struct.pack("!IB", RECORD_SIZE, len(sender_public)) + sender_public
    # 末尾の 0x02 は「最後の区切り」の印（RFC 8188）
    return header + AESGCM(key).encrypt(nonce, plaintext + b"\x02", None)


def vapid_authorization(
    endpoint: str, key: ec.EllipticCurvePrivateKey, subject: str, now: float | None = None
) -> str:
    """送り先ごとの署名（RFC 8292）。"""
    parts = urlsplit(endpoint)
    claims = {
        "aud": f"{parts.scheme}://{parts.netloc}",
        "exp": int(now if now is not None else time.time()) + JWT_SECONDS,
        "sub": subject,
    }
    unsigned = ".".join(
        _encode(json.dumps(part, separators=(",", ":")).encode())
        for part in ({"typ": "JWT", "alg": "ES256"}, claims)
    )
    r, s = decode_dss_signature(key.sign(unsigned.encode(), ec.ECDSA(SHA256())))
    signature = r.to_bytes(32, "big") + s.to_bytes(32, "big")
    return f"vapid t={unsigned}.{_encode(signature)}, k={_encode(public_key_bytes(key))}"


class WebPushSender:
    """Apple のプッシュ通知のサービスへ送る。失敗しても例外にせず、数を返す（メールと同じ扱い）。"""

    def __init__(
        self,
        private_key: str,
        subject: str,
        client: httpx.Client | None = None,
        timeout: float = 15.0,
    ) -> None:
        self._key = load_private_key(private_key)
        self._subject = subject
        # 転送先には送らない（送り先を Apple だけに限るため。httpx の既定だが、明示する）
        self._client = client or httpx.Client(timeout=timeout, follow_redirects=False)

    def send(self, messages: Sequence[PushMessage]) -> PushResult:
        result = PushResult()
        for message in messages:
            subscription = parse_web_push_token(message.to)
            if subscription is None:
                result.failed += 1
                logger.warning("web push subscription is not valid")
                continue
            payload = json.dumps(
                {"title": message.title, "body": message.body, "url": message.url},
                ensure_ascii=False,
            ).encode()
            try:
                response = self._client.post(
                    subscription.endpoint,
                    content=encrypt_payload(payload, subscription.p256dh, subscription.auth),
                    headers={
                        "Authorization": vapid_authorization(
                            subscription.endpoint, self._key, self._subject
                        ),
                        "Content-Encoding": "aes128gcm",
                        "Content-Type": "application/octet-stream",
                        "TTL": str(TTL_SECONDS),
                        "Urgency": "high",
                    },
                )
            except (httpx.HTTPError, ValueError) as exc:
                logger.warning("web push request failed: %s", type(exc).__name__)
                result.failed += 1
                continue
            if response.is_success:
                result.sent += 1
                continue
            result.failed += 1
            if response.status_code in (404, 410):
                result.unregistered.append(message.to)
            else:
                logger.warning("web push was not accepted (status %s)", response.status_code)
        return result
