"""ワーカーの設定（環境変数から読む）。"""

from functools import lru_cache

from pydantic import Field
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", env_file_encoding="utf-8", extra="ignore")

    supabase_url: str = Field(default="http://127.0.0.1:54321")
    supabase_secret_key: str = Field(default="")
    worker_shared_secret: str = Field(default="")
    conversation_engine: str = Field(default="mock")
    persona_generator: str = Field(default="template")
    request_timeout_seconds: float = Field(default=20.0)


@lru_cache
def get_settings() -> Settings:
    return Settings()
