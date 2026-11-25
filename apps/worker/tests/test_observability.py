import logging

from sakini_worker.config import Settings
from sakini_worker.observability import (
    RedactingFormatter,
    batch_monitor_config,
    init_sentry,
    redact_text,
    scrub_event,
)


def test_sentry_is_off_without_dsn() -> None:
    assert init_sentry(Settings(_env_file=None, sentry_dsn=""), "test") is False


def test_scrub_event_removes_personal_information() -> None:
    event = scrub_event(
        {
            "user": {"id": "u1", "email": "a@example.com"},
            "request": {
                "url": "https://worker.example/internal/persona/generate?x=1",
                "data": {"user_id": "u1"},
                "cookies": {"a": "b"},
                "query_string": "x=1",
                "env": {"REMOTE_ADDR": "1.2.3.4"},
                "headers": {"Authorization": "Bearer secret", "User-Agent": "vercel"},
            },
        }
    )
    assert "user" not in event
    assert event["request"] == {
        "url": "https://worker.example/internal/persona/generate",
        "headers": {"user-agent": "vercel"},
    }


def test_batch_monitor_follows_the_schedule() -> None:
    config = batch_monitor_config(Settings(_env_file=None, batch_cron="30 21 * * *"))
    assert config["schedule"] == {"type": "crontab", "value": "30 21 * * *"}
    assert config["timezone"] == "Asia/Tokyo"


def test_redact_text_hides_emails_and_row_contents() -> None:
    """メールアドレスと、DB のエラーに載る行の中身を伏せる（設計判断 84）。"""
    assert (
        redact_text("failed to send to hanako@example.com") == "failed to send to [メールアドレス]"
    )
    assert (
        redact_text(
            'new row violates check constraint "x"\nFailing row contains (u1, 自己紹介の本文)'
        )
        == 'new row violates check constraint "x"\nFailing row contains (省略)'
    )
    assert (
        redact_text("Key (email)=(taro@example.com) already exists.")
        == "Key (省略) already exists."
    )
    assert redact_text("session 123 failed") == "session 123 failed"


def test_scrub_event_redacts_exceptions_logs_and_breadcrumbs() -> None:
    event = scrub_event(
        {
            "exception": {"values": [{"type": "APIError", "value": "Failing row contains (a, b)"}]},
            "logentry": {"message": "mail to %s", "params": ["a@example.com"]},
            "breadcrumbs": {
                "values": [{"message": "to b@example.com", "data": {"to": "c@example.com"}}]
            },
            "extra": {"details": "Key (email)=(d@example.com) already exists."},
        }
    )
    text = str(event)
    assert "@example.com" not in text
    assert "Failing row contains (省略)" in text
    assert "Key (省略)" in text


def test_logs_hide_personal_information() -> None:
    formatter = RedactingFormatter("%(message)s")
    record = logging.LogRecord(
        "sakini_worker.test",
        logging.ERROR,
        __file__,
        1,
        "mail to %s failed",
        ("a@example.com",),
        None,
    )
    assert formatter.format(record) == "mail to [メールアドレス] failed"
