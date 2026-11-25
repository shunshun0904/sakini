"""Google Play の課金の同期（Notion #76・設計判断 106）。

ワーカーが10分ごとに動かす（python -m sakini_worker.google_play）：
  1. Google Play の通知（Real-time developer notifications）を、Cloud Pub/Sub の取り出し用の
     サブスクリプションから取りに行く（projects.subscriptions.pull）。知らせのあった購入を
     Google Play Developer API で確かめ（purchases.subscriptionsv2.get）、DB の
     record_google_play_purchase で状態を書いてから、Pub/Sub に受け取ったと返す（acknowledge）。
     書けなかった知らせは返さない（Pub/Sub がもう一度届ける）
  2. 期限が近い・過ぎた有料会員と、まだ承認していない購入を確かめ直す
     （知らせが届かなかったときの保険）
  3. 承認がまだの購入を承認する（purchases.subscriptions.acknowledge。
     3日以内に承認しないと返金される）
  4. 友だち紹介の「1か月無料」を、Google Play で有料会員中の人には次の請求日を30日遅らせて渡す
     （purchases.subscriptionsv2.defer。オーナーの判断）
送り先と形は、Google の公式クライアントに入っている API の定義（androidpublisher v3・pubsub v1）で
確かめた。パッケージ名かサービスアカウントの鍵がないときは何もしない。Pub/Sub のサブスクリプションが
ないときは 2〜4 だけをする。
購入トークンと購入に付けた ID はログに出さない。
"""

from __future__ import annotations

import base64
import binascii
import json
import logging
import sys
from collections.abc import Iterable, Sequence
from dataclasses import asdict, dataclass
from datetime import UTC, datetime, timedelta
from typing import Any, Protocol
from urllib.parse import quote

import httpx

from sakini_worker.config import Settings, get_settings

logger = logging.getLogger("sakini_worker.google_play")

ANDROID_PUBLISHER_URL = "https://androidpublisher.googleapis.com/androidpublisher/v3/applications"
PUBSUB_URL = "https://pubsub.googleapis.com/v1"
SCOPES = (
    "https://www.googleapis.com/auth/androidpublisher",
    "https://www.googleapis.com/auth/pubsub",
)
# 友だち紹介の「1か月無料」で遅らせる日数（Web の Stripe の無料期間と同じ30日）
FREE_MONTH = timedelta(days=30)
# 期限がこの時間内に来る（または過ぎた）有料会員を、知らせがなくても確かめ直す
RECHECK_WITHIN = timedelta(hours=1)
RECHECK_LIMIT = 200
PULL_BATCH = 100
MAX_PULLS_PER_RUN = 10
# 承認された購入と、そうでない（Web で有料会員中など）購入の記録の結果
NOT_ACKNOWLEDGED_OUTCOMES = frozenset({"stripe_active", "already_subscribed"})


class GooglePlayApiError(Exception):
    def __init__(self, message: str, status: int) -> None:
        super().__init__(message)
        self.status = status


class TokenSource(Protocol):
    def token(self) -> str: ...


class ServiceAccountTokens:
    """サービスアカウントの鍵（JSON）から、API を呼ぶアクセストークンを作る（google-auth）。"""

    def __init__(self, info: dict[str, Any]) -> None:
        from google.oauth2 import service_account

        self._credentials = service_account.Credentials.from_service_account_info(
            info, scopes=list(SCOPES)
        )

    def token(self) -> str:
        if not self._credentials.valid:
            from google.auth.transport.requests import Request

            self._credentials.refresh(Request())
        return str(self._credentials.token)


class GooglePlayApi:
    """Google Play Developer API と Cloud Pub/Sub の、使うところだけ。"""

    def __init__(
        self,
        package_name: str,
        tokens: TokenSource,
        client: httpx.Client | None = None,
        timeout: float = 20.0,
    ) -> None:
        self.package_name = package_name
        self._tokens = tokens
        self._client = client or httpx.Client(timeout=timeout)

    def close(self) -> None:
        self._client.close()

    def _call(self, url: str, body: dict[str, Any] | None = None) -> httpx.Response:
        headers = {"Authorization": f"Bearer {self._tokens.token()}"}
        if body is None:
            return self._client.get(url, headers=headers)
        return self._client.post(url, json=body, headers=headers)

    def _purchase_url(self, path: str) -> str:
        return f"{ANDROID_PUBLISHER_URL}/{quote(self.package_name, safe='')}/purchases/{path}"

    def get_subscription(self, purchase_token: str) -> dict[str, Any] | None:
        """定期購入の今の状態（SubscriptionPurchaseV2）。

        購入トークンが正しくない・見つからなければ None。
        """
        response = self._call(
            self._purchase_url(f"subscriptionsv2/tokens/{quote(purchase_token, safe='')}")
        )
        if response.status_code in (400, 404, 410):
            return None
        if response.status_code >= 400:
            raise GooglePlayApiError("purchases.subscriptionsv2.get failed", response.status_code)
        body = response.json()
        return body if isinstance(body, dict) else None

    def acknowledge(self, product_id: str, purchase_token: str) -> None:
        response = self._call(
            self._purchase_url(
                f"subscriptions/{quote(product_id, safe='')}"
                f"/tokens/{quote(purchase_token, safe='')}:acknowledge"
            ),
            {},
        )
        if response.status_code >= 400:
            raise GooglePlayApiError(
                "purchases.subscriptions.acknowledge failed", response.status_code
            )

    def defer(self, purchase_token: str, etag: str, duration: timedelta) -> list[str]:
        """更新を遅らせ、新しい期限を返す。

        etag は get_subscription の結果のもの（変わっていたら失敗する）。
        """
        response = self._call(
            self._purchase_url(f"subscriptionsv2/tokens/{quote(purchase_token, safe='')}:defer"),
            {
                "deferralContext": {
                    "deferDuration": f"{int(duration.total_seconds())}s",
                    "etag": etag,
                }
            },
        )
        if response.status_code >= 400:
            raise GooglePlayApiError("purchases.subscriptionsv2.defer failed", response.status_code)
        body = response.json()
        items = body.get("itemExpiryTimeDetails") if isinstance(body, dict) else None
        return [
            str(item["expiryTime"])
            for item in items or []
            if isinstance(item, dict) and item.get("expiryTime")
        ]

    def pull(self, subscription: str, max_messages: int = PULL_BATCH) -> list[dict[str, Any]]:
        response = self._call(
            f"{PUBSUB_URL}/{subscription}:pull",
            {"maxMessages": max_messages, "returnImmediately": True},
        )
        if response.status_code >= 400:
            raise GooglePlayApiError("pubsub pull failed", response.status_code)
        body = response.json()
        messages = body.get("receivedMessages") if isinstance(body, dict) else None
        return [m for m in messages or [] if isinstance(m, dict)]

    def acknowledge_messages(self, subscription: str, ack_ids: Sequence[str]) -> None:
        if not ack_ids:
            return
        response = self._call(f"{PUBSUB_URL}/{subscription}:acknowledge", {"ackIds": list(ack_ids)})
        if response.status_code >= 400:
            raise GooglePlayApiError("pubsub acknowledge failed", response.status_code)


@dataclass(frozen=True)
class Notification:
    """Google Play の通知（DeveloperNotification）から読んだもの。"""

    kind: str  # subscription・voided・test・other
    purchase_token: str | None = None
    package_name: str | None = None


def parse_notification(message: dict[str, Any]) -> Notification:
    """Pub/Sub の受け取ったメッセージから、Google Play の通知を読む（読めなければ other）。"""
    data = (
        message.get("message", {}).get("data") if isinstance(message.get("message"), dict) else None
    )
    if not isinstance(data, str):
        return Notification("other")
    try:
        text = base64.b64decode(data + "=" * (-len(data) % 4), altchars=b"-_")
        body = json.loads(text)
    except (binascii.Error, ValueError):
        return Notification("other")
    if not isinstance(body, dict):
        return Notification("other")
    package = body.get("packageName") if isinstance(body.get("packageName"), str) else None
    subscription = body.get("subscriptionNotification")
    if isinstance(subscription, dict) and isinstance(subscription.get("purchaseToken"), str):
        return Notification("subscription", subscription["purchaseToken"], package)
    voided = body.get("voidedPurchaseNotification")
    # productType 1 が定期購入（返金・取り消し）
    if (
        isinstance(voided, dict)
        and voided.get("productType") == 1
        and isinstance(voided.get("purchaseToken"), str)
    ):
        return Notification("voided", voided["purchaseToken"], package)
    if isinstance(body.get("testNotification"), dict):
        return Notification("test", None, package)
    return Notification("other", None, package)


@dataclass(frozen=True)
class GooglePlayRecord:
    """DB の record_google_play_purchase の結果。"""

    outcome: str  # recorded・stored・stripe_active・already_subscribed・unknown_user
    should_acknowledge: bool = False
    status: str | None = None


@dataclass(frozen=True)
class GooglePlayReward:
    """Google Play で有料会員中の人の、まだ使っていない1か月無料。"""

    reward_id: str
    user_id: str
    purchase_token: str


class GooglePlaySource(Protocol):
    def record_google_play_purchase(
        self, purchase_token: str, purchase: dict[str, Any]
    ) -> GooglePlayRecord: ...

    def mark_google_play_acknowledged(self, purchase_token: str) -> None: ...

    def google_play_tokens_to_recheck(
        self, now: datetime, within: timedelta, limit: int
    ) -> list[str]: ...

    def google_play_free_month_rewards(self) -> list[GooglePlayReward]: ...

    def mark_google_play_reward_applied(self, reward_id: str, reference: str) -> bool: ...


@dataclass
class GooglePlaySyncReport:
    notifications: int = 0  # 読んだ Google Play の通知
    test_notifications: int = 0
    checked: int = 0  # Google Play で確かめた購入
    recorded: int = 0
    acknowledged: int = 0
    not_acknowledged: int = 0  # Web で有料会員中・二重の購入（Google Play が返金する）
    unknown: int = 0  # 誰の購入か分からない・Google Play にない購入
    rewards_applied: int = 0
    failed: int = 0


def _product_id(purchase: dict[str, Any]) -> str | None:
    for item in purchase.get("lineItems") or []:
        if isinstance(item, dict) and isinstance(item.get("productId"), str):
            return item["productId"]
    return None


class GooglePlaySync:
    def __init__(
        self,
        api: GooglePlayApi,
        source: GooglePlaySource,
        subscription: str = "",
        now: datetime | None = None,
    ) -> None:
        self._api = api
        self._source = source
        self._subscription = subscription
        self._now = now
        # この回で確かめた購入トークンと、書けたかどうか
        # （同じ購入の知らせが重なっても1回だけ確かめる）
        self._results: dict[str, bool] = {}
        self.report = GooglePlaySyncReport()

    def run(self) -> GooglePlaySyncReport:
        now = self._now or datetime.now(UTC)
        if self._subscription:
            self._read_notifications()
        for token in self._source.google_play_tokens_to_recheck(now, RECHECK_WITHIN, RECHECK_LIMIT):
            if token not in self._results:
                self._results[token] = self._check(token)
        self._apply_free_months()
        return self.report

    # ------------------------------------------------------------------ 通知

    def _read_notifications(self) -> None:
        for _ in range(MAX_PULLS_PER_RUN):
            messages = self._api.pull(self._subscription)
            if not messages:
                return
            done: list[str] = []
            for message in messages:
                ack_id = message.get("ackId")
                if not isinstance(ack_id, str):
                    continue
                if self._handle(parse_notification(message)):
                    done.append(ack_id)
            self._api.acknowledge_messages(self._subscription, done)
            if len(messages) < PULL_BATCH:
                return

    def _handle(self, notification: Notification) -> bool:
        """通知を処理する。受け取ったと返してよければ True。

        書けなかったら False（Pub/Sub に、もう一度届けてもらう）。
        """
        if notification.package_name not in (None, self._api.package_name):
            return True  # ほかのアプリの通知は使わない
        if notification.kind == "test":
            self.report.test_notifications += 1
            logger.info("received a test notification from Google Play")
            return True
        if notification.kind not in ("subscription", "voided") or not notification.purchase_token:
            return True
        self.report.notifications += 1
        token = notification.purchase_token
        if token not in self._results:
            self._results[token] = self._check(token)
        return self._results[token]

    # ------------------------------------------------------------------ 購入

    def _check(self, token: str) -> bool:
        try:
            purchase = self._api.get_subscription(token)
            self.report.checked += 1
            if purchase is None:
                self.report.unknown += 1
                return True
            record = self._source.record_google_play_purchase(token, purchase)
            if record.outcome == "unknown_user":
                self.report.unknown += 1
                return True
            if record.outcome == "recorded":
                self.report.recorded += 1
            if record.outcome in NOT_ACKNOWLEDGED_OUTCOMES:
                self.report.not_acknowledged += 1
            if record.should_acknowledge:
                product_id = _product_id(purchase)
                if product_id is None:
                    return True
                self._api.acknowledge(product_id, token)
                self._source.mark_google_play_acknowledged(token)
                self.report.acknowledged += 1
            return True
        except Exception:
            logger.exception("failed to sync a Google Play purchase")
            self.report.failed += 1
            return False

    # ------------------------------------------------------------------ 友だち紹介の特典

    def _apply_free_months(self) -> None:
        for reward in self._source.google_play_free_month_rewards():
            try:
                purchase = self._api.get_subscription(reward.purchase_token)
                etag = purchase.get("etag") if purchase else None
                if (
                    not purchase
                    or purchase.get("subscriptionState") != "SUBSCRIPTION_STATE_ACTIVE"
                    or not isinstance(etag, str)
                ):
                    continue
                expiries = self._api.defer(reward.purchase_token, etag, FREE_MONTH)
                reference = f"google_play_defer:{max(expiries) if expiries else ''}"
                if self._source.mark_google_play_reward_applied(reward.reward_id, reference):
                    self.report.rewards_applied += 1
                # 新しい期限を有料会員の状態に書く
                refreshed = self._api.get_subscription(reward.purchase_token)
                if refreshed is not None:
                    self._source.record_google_play_purchase(reward.purchase_token, refreshed)
            except Exception:
                logger.exception("failed to apply a referral reward to a Google Play subscription")
                self.report.failed += 1


def build_google_play_api(settings: Settings) -> GooglePlayApi | None:
    """設定がそろっているときだけ、API を呼ぶ仕組みを作る（そろっていなければ None）。"""
    package = settings.google_play_package_name.strip()
    raw = settings.google_play_service_account_json
    if not package or not raw:
        return None
    try:
        info = json.loads(raw)
    except ValueError:
        logger.error("GOOGLE_PLAY_SERVICE_ACCOUNT_JSON is not valid JSON")
        return None
    try:
        tokens = ServiceAccountTokens(info if isinstance(info, dict) else {})
    except (ValueError, KeyError):
        logger.error("GOOGLE_PLAY_SERVICE_ACCOUNT_JSON is not a service account key")
        return None
    return GooglePlayApi(package, tokens, timeout=settings.request_timeout_seconds)


def _summary(report: GooglePlaySyncReport) -> Iterable[str]:
    return (f"{key}={value}" for key, value in asdict(report).items())


def main(settings: Settings | None = None) -> None:
    import sentry_sdk

    from sakini_worker.observability import configure_logging, init_sentry
    from sakini_worker.repository import SupabaseRepository

    configure_logging()
    settings = settings or get_settings()
    init_sentry(settings, "google-play-sync")
    api = build_google_play_api(settings)
    if api is None:
        logger.info("Google Play is not configured; nothing to do")
        return
    repo = SupabaseRepository(
        settings.supabase_url, settings.supabase_secret_key, settings.request_timeout_seconds
    )
    try:
        report = GooglePlaySync(api, repo, settings.google_play_pubsub_subscription.strip()).run()
    except Exception:
        logger.exception("Google Play sync failed")
        sentry_sdk.flush()
        sys.exit(1)
    finally:
        repo.close()
        api.close()
    line = json.dumps(asdict(report), ensure_ascii=False)
    logger.info("Google Play sync finished: %s", " ".join(_summary(report)))
    print(line)
    if report.failed:
        sentry_sdk.capture_message(
            f"Google Play sync: {report.failed} purchases failed", level="warning"
        )
    sentry_sdk.flush()


if __name__ == "__main__":
    main()
