"""エラー監視（Sentry）とログ。SENTRY_DSN がなければ Sentry には何も送らない。

マッチングアプリなので、会話・人物像・メールアドレスなどの個人情報は
送らない・残さない（設計判断 84）。
- スタックの変数（会話や人物像が入る）は送らない（include_local_variables=False）
- リクエストの本文・Cookie・ヘッダー（端末の種類のほか）・利用者の情報は消してから送る
- メールアドレスと、DB のエラーに載る行の中身（Failing row contains … など）は、
  Sentry にもログにも伏せる
"""

from __future__ import annotations

import logging
import re
from typing import Any

import sentry_sdk

from sakini_worker.config import Settings

logger = logging.getLogger("sakini_worker.observability")

# 日次バッチの監視（Sentry Crons）。起動しなかった・失敗したときに知らせる
BATCH_MONITOR_SLUG = "sakini-daily-matching"
BACKUP_MONITOR_SLUG = "sakini-nightly-backup"


LOG_FORMAT = "%(asctime)s %(levelname)s %(name)s %(message)s"

_EMAIL = re.compile(r"[A-Za-z0-9._%+\-]+@[A-Za-z0-9.\-]+\.[A-Za-z]{2,}")
# Postgres の制約違反のエラーには、行の中身（本文・人物像など）や値が載る
_FAILING_ROW = re.compile(r"Failing row contains \(.*")
_KEY_VALUE = re.compile(r"Key \(.*?\)=\(.*?\)")


def redact_text(text: str) -> str:
    """メールアドレスと、DB のエラーに載る行の中身を伏せる。"""
    text = _FAILING_ROW.sub("Failing row contains (省略)", text)
    text = _KEY_VALUE.sub("Key (省略)", text)
    return _EMAIL.sub("[メールアドレス]", text)


def _redact(value: Any) -> Any:
    if isinstance(value, str):
        return redact_text(value)
    if isinstance(value, list):
        return [_redact(item) for item in value]
    if isinstance(value, dict):
        return {key: _redact(item) for key, item in value.items()}
    return value


class RedactingFormatter(logging.Formatter):
    """ログ（標準出力 → CloudWatch Logs）の文と例外の中身から、個人情報を伏せる。"""

    def format(self, record: logging.LogRecord) -> str:
        return redact_text(super().format(record))


def configure_logging() -> None:
    """ログの出し方を決める（すでに決まっていれば何もしない。テストのログの取り込みを壊さない）。"""
    handler = logging.StreamHandler()
    handler.setFormatter(RedactingFormatter(LOG_FORMAT))
    logging.basicConfig(level=logging.INFO, handlers=[handler])


def scrub_event(event: dict[str, Any], hint: dict[str, Any] | None = None) -> dict[str, Any]:
    """送る前に、個人情報になりうるものを消す。"""
    event.pop("user", None)
    # 例外の文・ログの文・パンくず・追加の情報に載ったメールアドレスや行の中身を伏せる
    for key in ("message", "logentry", "exception", "breadcrumbs", "extra"):
        if key in event:
            event[key] = _redact(event[key])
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


def backup_monitor_config(settings: Settings) -> dict[str, Any]:
    """毎晩のバックアップの予定（EventBridge Scheduler と同じ時刻にする）。"""
    return {
        "schedule": {"type": "crontab", "value": settings.backup_cron},
        "timezone": "Asia/Tokyo",
        "checkin_margin": 30,  # 予定から30分たっても始まらなければ知らせる
        "max_runtime": 60,  # 1時間たっても終わらなければ知らせる
    }
