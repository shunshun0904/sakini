"""ワーカーの設定の確認（本番で仮の実装のまま動かさない）。"""

import pytest
from pydantic import ValidationError

from sakini_worker.config import Settings


def test_development_allows_the_placeholder_implementations() -> None:
    settings = Settings(_env_file=None)
    assert (settings.app_env, settings.conversation_engine, settings.persona_generator) == (
        "development",
        "mock",
        "template",
    )


def test_production_refuses_the_placeholder_engine_and_persona_generator() -> None:
    with pytest.raises(ValidationError) as excinfo:
        Settings(_env_file=None, app_env="production")
    message = str(excinfo.value)
    assert "CONVERSATION_ENGINE を simple にする" in message
    assert "PERSONA_GENERATOR を claude にする" in message


def test_production_refuses_only_the_one_left_as_a_placeholder() -> None:
    with pytest.raises(ValidationError) as excinfo:
        Settings(_env_file=None, app_env="production", conversation_engine="simple")
    assert "PERSONA_GENERATOR" in str(excinfo.value)
    assert "CONVERSATION_ENGINE" not in str(excinfo.value)


def test_production_with_claude_starts() -> None:
    settings = Settings(
        _env_file=None,
        app_env="production",
        conversation_engine="simple",
        persona_generator="claude",
        mail_transport="smtp",
    )
    assert settings.app_env == "production"


def test_production_refuses_to_log_mails_instead_of_sending() -> None:
    """console のままだと、宛先と本文をログに出してしまう（設計判断 84）。"""
    with pytest.raises(ValidationError) as excinfo:
        Settings(
            _env_file=None,
            app_env="production",
            conversation_engine="simple",
            persona_generator="claude",
        )
    assert "MAIL_TRANSPORT を smtp にする" in str(excinfo.value)


def test_app_env_is_read_from_the_environment(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("APP_ENV", "production")
    monkeypatch.setenv("CONVERSATION_ENGINE", "simple")
    monkeypatch.setenv("PERSONA_GENERATOR", "claude")
    monkeypatch.setenv("MAIL_TRANSPORT", "smtp")
    assert Settings(_env_file=None).app_env == "production"
    monkeypatch.setenv("CONVERSATION_ENGINE", "mock")
    with pytest.raises(ValidationError):
        Settings(_env_file=None)
