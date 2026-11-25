"""Google Play の課金の同期（設計判断 106）。

Google Play Developer API と Pub/Sub は偽物（httpx の MockTransport）に、
DB は偽物の記録に差し替える。
"""

from __future__ import annotations

import base64
import json
from datetime import UTC, datetime, timedelta
from typing import Any

import httpx
from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric import rsa

from sakini_worker.config import Settings
from sakini_worker.google_play import (
    ANDROID_PUBLISHER_URL,
    FREE_MONTH,
    PUBSUB_URL,
    GooglePlayApi,
    GooglePlayRecord,
    GooglePlayReward,
    GooglePlaySync,
    build_google_play_api,
    parse_notification,
)

PACKAGE = "jp.example.sakini"
SUBSCRIPTION = "projects/sakini-play/subscriptions/rtdn"
BASE = f"{ANDROID_PUBLISHER_URL}/{PACKAGE}/purchases"
NOW = datetime(2026, 12, 1, 9, 0, tzinfo=UTC)


class FakeTokens:
    def token(self) -> str:
        return "access-token"


def purchase(state: str = "SUBSCRIPTION_STATE_ACTIVE", etag: str = "etag-1") -> dict[str, Any]:
    return {
        "subscriptionState": state,
        "acknowledgementState": "ACKNOWLEDGEMENT_STATE_PENDING",
        "etag": etag,
        "lineItems": [{"productId": "sakini_membership", "expiryTime": "2026-12-31T00:00:00Z"}],
    }


def received(ack_id: str, body: dict[str, Any], urlsafe: bool = False) -> dict[str, Any]:
    raw = json.dumps(body).encode()
    data = (base64.urlsafe_b64encode if urlsafe else base64.b64encode)(raw).decode()
    return {"ackId": ack_id, "message": {"data": data, "messageId": ack_id}}


def subscription_notice(token: str, package: str = PACKAGE) -> dict[str, Any]:
    return {
        "version": "1.0",
        "packageName": package,
        "eventTimeMillis": "1764579600000",
        "subscriptionNotification": {
            "version": "1.0",
            "notificationType": 4,
            "purchaseToken": token,
        },
    }


class FakeGoogle:
    """Google Play Developer API と Pub/Sub の偽物（購入トークンごとの状態と、届いた知らせ）。"""

    def __init__(self) -> None:
        self.purchases: dict[str, dict[str, Any]] = {}
        self.messages: list[dict[str, Any]] = []
        self.acked_messages: list[str] = []
        self.acknowledged: list[tuple[str, str]] = []
        self.deferred: list[tuple[str, dict[str, Any]]] = []
        self.failing_tokens: set[str] = set()
        self.requests: list[httpx.Request] = []

    def handle(self, request: httpx.Request) -> httpx.Response:
        self.requests.append(request)
        url = str(request.url)
        body = json.loads(request.content) if request.content else None
        if url == f"{PUBSUB_URL}/{SUBSCRIPTION}:pull":
            batch, self.messages = self.messages, []
            return httpx.Response(200, json={"receivedMessages": batch} if batch else {})
        if url == f"{PUBSUB_URL}/{SUBSCRIPTION}:acknowledge":
            self.acked_messages += body["ackIds"]
            return httpx.Response(200, json={})
        if url.startswith(f"{BASE}/subscriptionsv2/tokens/") and url.endswith(":defer"):
            token = url.removeprefix(f"{BASE}/subscriptionsv2/tokens/").removesuffix(":defer")
            self.deferred.append((token, body))
            item = {"productId": "sakini_membership", "expiryTime": "2027-01-30T00:00:00Z"}
            return httpx.Response(200, json={"itemExpiryTimeDetails": [item]})
        if url.startswith(f"{BASE}/subscriptionsv2/tokens/"):
            token = url.removeprefix(f"{BASE}/subscriptionsv2/tokens/")
            if token in self.failing_tokens:
                return httpx.Response(503, json={})
            found = self.purchases.get(token)
            return httpx.Response(200, json=found) if found else httpx.Response(404, json={})
        if url.startswith(f"{BASE}/subscriptions/") and url.endswith(":acknowledge"):
            product, _, rest = url.removeprefix(f"{BASE}/subscriptions/").partition("/tokens/")
            self.acknowledged.append((product, rest.removesuffix(":acknowledge")))
            return httpx.Response(204)
        return httpx.Response(500, json={"error": url})

    def api(self) -> GooglePlayApi:
        client = httpx.Client(transport=httpx.MockTransport(self.handle))
        return GooglePlayApi(PACKAGE, FakeTokens(), client=client)


class FakeSource:
    def __init__(self) -> None:
        self.records: list[str] = []
        self.outcomes: dict[str, GooglePlayRecord] = {}
        self.acknowledged: list[str] = []
        self.recheck: list[str] = []
        self.rewards: list[GooglePlayReward] = []
        self.applied: list[tuple[str, str]] = []

    def record_google_play_purchase(
        self, purchase_token: str, purchase: dict[str, Any]
    ) -> GooglePlayRecord:
        self.records.append(purchase_token)
        return self.outcomes.get(
            purchase_token, GooglePlayRecord("recorded", should_acknowledge=True, status="active")
        )

    def mark_google_play_acknowledged(self, purchase_token: str) -> None:
        self.acknowledged.append(purchase_token)

    def google_play_tokens_to_recheck(
        self, now: datetime, within: timedelta, limit: int
    ) -> list[str]:
        return list(self.recheck)

    def google_play_free_month_rewards(self) -> list[GooglePlayReward]:
        return list(self.rewards)

    def mark_google_play_reward_applied(self, reward_id: str, reference: str) -> bool:
        self.applied.append((reward_id, reference))
        return True


def test_notifications_are_parsed_from_pubsub_messages() -> None:
    notice = parse_notification(received("a", subscription_notice("tok-1")))
    assert (notice.kind, notice.purchase_token, notice.package_name) == (
        "subscription",
        "tok-1",
        PACKAGE,
    )
    # URL で使える形の base64 でも読む
    assert parse_notification(received("b", subscription_notice("tok-2"), urlsafe=True)).kind == (
        "subscription"
    )
    voided = {
        "packageName": PACKAGE,
        "voidedPurchaseNotification": {
            "purchaseToken": "tok-3",
            "orderId": "GPA.1",
            "productType": 1,
            "refundType": 1,
        },
    }
    assert parse_notification(received("c", voided)).purchase_token == "tok-3"
    one_time = {
        "packageName": PACKAGE,
        "voidedPurchaseNotification": {"purchaseToken": "tok-4", "productType": 2},
    }
    assert parse_notification(received("d", one_time)).kind == "other"
    assert (
        parse_notification(received("e", {"testNotification": {"version": "1.0"}})).kind == "test"
    )
    assert parse_notification({"ackId": "f", "message": {"data": "!!!"}}).kind == "other"


def test_a_notified_purchase_is_recorded_acknowledged_and_the_message_is_returned() -> None:
    google, source = FakeGoogle(), FakeSource()
    google.purchases["tok-1"] = purchase()
    google.messages = [
        received("m1", subscription_notice("tok-1")),
        received("m2", subscription_notice("tok-1")),  # 同じ購入の知らせが重なっても1回だけ確かめる
        received("m3", {"packageName": PACKAGE, "testNotification": {"version": "1.0"}}),
        received("m4", subscription_notice("tok-x", package="com.other.app")),
    ]

    report = GooglePlaySync(google.api(), source, SUBSCRIPTION, now=NOW).run()

    assert source.records == ["tok-1"]
    assert google.acknowledged == [("sakini_membership", "tok-1")]
    assert source.acknowledged == ["tok-1"]
    assert google.acked_messages == ["m1", "m2", "m3", "m4"]
    assert (report.notifications, report.test_notifications, report.recorded) == (2, 1, 1)
    assert (report.acknowledged, report.failed) == (1, 0)
    assert all(r.headers["authorization"] == "Bearer access-token" for r in google.requests)


def test_a_purchase_that_could_not_be_checked_is_left_for_redelivery() -> None:
    google, source = FakeGoogle(), FakeSource()
    google.failing_tokens.add("tok-1")
    google.purchases["tok-2"] = purchase()
    google.messages = [
        received("m1", subscription_notice("tok-1")),
        received("m2", subscription_notice("tok-2")),
    ]

    report = GooglePlaySync(google.api(), source, SUBSCRIPTION, now=NOW).run()

    # Google Play に確かめられなかった知らせは返さない（Pub/Sub がもう一度届ける）
    assert google.acked_messages == ["m2"]
    assert report.failed == 1


def test_refused_and_unknown_purchases_are_not_acknowledged() -> None:
    google, source = FakeGoogle(), FakeSource()
    google.purchases["tok-web"] = purchase()
    google.purchases["tok-who"] = purchase()
    source.outcomes["tok-web"] = GooglePlayRecord("stripe_active", status="active")
    source.outcomes["tok-who"] = GooglePlayRecord("unknown_user")
    google.messages = [
        received("m1", subscription_notice("tok-web")),
        received("m2", subscription_notice("tok-who")),
        received("m3", subscription_notice("tok-gone")),  # Google Play にない購入
    ]

    report = GooglePlaySync(google.api(), source, SUBSCRIPTION, now=NOW).run()

    assert google.acknowledged == []
    assert google.acked_messages == ["m1", "m2", "m3"]
    assert (report.not_acknowledged, report.unknown) == (1, 2)


def test_expiring_and_unacknowledged_purchases_are_rechecked_without_notifications() -> None:
    google, source = FakeGoogle(), FakeSource()
    google.purchases["tok-1"] = purchase("SUBSCRIPTION_STATE_EXPIRED")
    source.recheck = ["tok-1"]
    source.outcomes["tok-1"] = GooglePlayRecord("recorded", status="canceled")

    # Pub/Sub のサブスクリプションがなくても、確かめ直しはする
    report = GooglePlaySync(google.api(), source, "", now=NOW).run()

    assert source.records == ["tok-1"]
    assert not any("pubsub" in str(r.url) for r in google.requests)
    assert (report.checked, report.acknowledged) == (1, 0)


def test_a_referral_free_month_defers_the_next_renewal_by_30_days() -> None:
    google, source = FakeGoogle(), FakeSource()
    google.purchases["tok-1"] = purchase(etag="etag-now")
    source.rewards = [GooglePlayReward("reward-1", "user-1", "tok-1")]

    report = GooglePlaySync(google.api(), source, "", now=NOW).run()

    assert timedelta(days=30) == FREE_MONTH
    assert google.deferred == [
        ("tok-1", {"deferralContext": {"deferDuration": "2592000s", "etag": "etag-now"}})
    ]
    assert source.applied == [("reward-1", "google_play_defer:2027-01-30T00:00:00Z")]
    # 遅らせた後の期限を、有料会員の状態に書き直す
    assert source.records == ["tok-1"]
    assert report.rewards_applied == 1


def test_a_free_month_waits_while_the_subscription_is_not_active() -> None:
    google, source = FakeGoogle(), FakeSource()
    google.purchases["tok-1"] = purchase("SUBSCRIPTION_STATE_IN_GRACE_PERIOD")
    source.rewards = [GooglePlayReward("reward-1", "user-1", "tok-1")]

    GooglePlaySync(google.api(), source, "", now=NOW).run()

    assert google.deferred == [] and source.applied == []


def test_google_play_is_off_until_the_package_and_key_are_set() -> None:
    assert build_google_play_api(Settings(_env_file=None)) is None
    assert (
        build_google_play_api(
            Settings(
                _env_file=None,
                google_play_package_name=PACKAGE,
                google_play_service_account_json="not json",
            )
        )
        is None
    )

    def settings_with(key: dict[str, str]) -> Settings:
        return Settings(
            _env_file=None,
            google_play_package_name=PACKAGE,
            google_play_service_account_json=json.dumps(key),
        )

    key = {
        "client_email": "play@example.iam.gserviceaccount.com",
        "token_uri": "https://oauth2.googleapis.com/token",
        "private_key": rsa.generate_private_key(public_exponent=65537, key_size=2048)
        .private_bytes(
            serialization.Encoding.PEM,
            serialization.PrivateFormat.PKCS8,
            serialization.NoEncryption(),
        )
        .decode(),
    }
    api = build_google_play_api(settings_with(key))
    assert isinstance(api, GooglePlayApi) and api.package_name == PACKAGE
    # 鍵の形が違えば動かさない
    assert build_google_play_api(settings_with({**key, "private_key": "not a key"})) is None
    assert build_google_play_api(settings_with({"client_email": key["client_email"]})) is None
