"""エラー監視（Sentry）。SENTRY_DSN がなければ何もしない。

マッチングアプリなので、会話・人物像・メールアドレスなどの個人情報は送らない。
- スタックの変数（会話や人物像が入る）は送らない（include_local_variables=False）
- リクエストの本文・Cookie・ヘッダー（端末の種類のほか）・利用者の情報は消してから送る
"""

from __future__ import annotations

import logging
from typing import Any

import sentry_sdk

from sakini_worker.config import Settings

logger = logging.getLogger("sakini_worker.observability")

# 日次バッチの監視（Sentry Crons）。起動しなかった・失敗したときに知らせる
BATCH_MONITOR_SLUG = "sakini-daily-matching"


def scrub_event(event: dict[str, Any], hint: dict[str, Any] | None = None) -> dict[str, Any]:
    """送る前に、個人情報になりうるものを消す。"""
    event.pop("user", None)
    request = event.get("request")
    if isinstance(request, dict):
        for key in ("cookies", "data", "query_string", "env"):
            request.pop(key, None)
        url = request.get("url")
        if isinstance(url, str):
            request["url"] = url.split("?", 1)[0]
        headers = request.get("headers") or {}
        user_agent = headers.get("User-Agent") or headers.get("user-agent")
        request["headers"] = {"user-agent": user_agent} if user_agent else {}
    return event


def init_sentry(settings: Settings, component: str) -> bool:
    """Sentry を使い始める。DSN がなければ何もせず False を返す。"""
    if not settings.sentry_dsn:
        return False
    sentry_sdk.init(
        dsn=settings.sentry_dsn,
        environment=settings.sentry_environment,
        send_default_pii=False,
        include_local_variables=False,
        max_request_body_size="never",
        traces_sample_rate=0,
        before_send=scrub_event,  # type: ignore[arg-type]
    )
    sentry_sdk.set_tag("component", component)
    logger.info("sentry enabled for %s", component)
    return True


def batch_monitor_config(settings: Settings) -> dict[str, Any]:
    """日次バッチの予定（EventBridge Scheduler と同じ時刻にする）。"""
    return {
        "schedule": {"type": "crontab", "value": settings.batch_cron},
        "timezone": "Asia/Tokyo",
        "checkin_margin": 30,  # 予定から30分たっても始まらなければ知らせる
        "max_runtime": 240,  # 4時間たっても終わらなければ知らせる
    }
