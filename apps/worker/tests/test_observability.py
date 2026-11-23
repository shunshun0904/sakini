from sakini_worker.config import Settings
from sakini_worker.observability import batch_monitor_config, init_sentry, scrub_event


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
