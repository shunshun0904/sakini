"""ワーカーの設定（環境変数から読む）。"""

from functools import lru_cache

from pydantic import Field
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", env_file_encoding="utf-8", extra="ignore")

    supabase_url: str = Field(default="http://127.0.0.1:54321")
    supabase_secret_key: str = Field(default="")
    worker_shared_secret: str = Field(default="")
    request_timeout_seconds: float = Field(default=20.0)

    # 会話エンジン（mock / simple）とペルソナ生成（template / claude）
    conversation_engine: str = Field(default="mock")
    persona_generator: str = Field(default="template")

    # Claude（simple エンジンと claude 生成で使う）。キーが空なら環境変数 ANTHROPIC_API_KEY を使う
    anthropic_api_key: str = Field(default="")
    conversation_model: str = Field(default="claude-haiku-5-5")
    judge_model: str = Field(default="claude-haiku-5-5")
    persona_model: str = Field(default="claude-haiku-5-5")

    # 日次バッチ
    batch_concurrency: int = Field(default=4)
    batch_max_attempts: int = Field(default=3)

    # 通知メール（Next.js と同じ設定。console はログに出すだけ）
    mail_transport: str = Field(default="console")
    mail_smtp_url: str = Field(default="smtp://127.0.0.1:54325")
    mail_from: str = Field(default="サキニ <no-reply@sakini.local>")
    site_url: str = Field(default="http://localhost:3000")


@lru_cache
def get_settings() -> Settings:
    return Settings()
