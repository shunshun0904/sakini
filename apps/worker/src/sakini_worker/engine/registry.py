"""会話エンジンとペルソナ生成の登録。CONVERSATION_ENGINE / PERSONA_GENERATOR で切り替える。

  mock    LLM を使わない仮のエンジン（テストとローカル開発用）
  simple  設計書の簡易版 v0.1（Claude と LangGraph）

全セッションに engine_name と engine_version を記録するので、同じペルソナの組で新旧エンジンを
再実行して比較できる。研究開発で作ったエンジンはここに追加する。
"""

from __future__ import annotations

from collections.abc import Callable
from typing import TYPE_CHECKING

from sakini_worker.engine.base import ConversationEngine
from sakini_worker.engine.mock import MockEngine
from sakini_worker.persona.base import PersonaGenerator
from sakini_worker.persona.template import TemplatePersonaGenerator

if TYPE_CHECKING:
    from sakini_worker.config import Settings


def _claude_client(settings: Settings | None):
    import anthropic

    api_key = settings.anthropic_api_key if settings and settings.anthropic_api_key else None
    # 待ち時間と自動のやり直しを決めておく（止まっているときに、1回で10分待たないように。
    # 設計判断 86）
    options = {
        "timeout": settings.anthropic_timeout_seconds if settings else 60.0,
        "max_retries": settings.anthropic_max_retries if settings else 2,
    }
    return (
        anthropic.Anthropic(api_key=api_key, **options)
        if api_key
        else anthropic.Anthropic(**options)
    )


def _simple(settings: Settings | None) -> ConversationEngine:
    from sakini_worker.engine.claude import DEFAULT_MODEL, SimpleClaudeEngine

    return SimpleClaudeEngine(
        client=_claude_client(settings),
        conversation_model=(settings.conversation_model if settings else None) or DEFAULT_MODEL,
        judge_model=(settings.judge_model if settings else None) or DEFAULT_MODEL,
        judge_prompt=settings.judge_prompt if settings else "v4",
        agent_prompt=settings.agent_prompt if settings else "v2",
        agent_thinking=settings.agent_thinking if settings else "off",
    )


_ENGINES: dict[str, Callable[[Settings | None], ConversationEngine]] = {
    "mock": lambda _settings: MockEngine(),
    "simple": _simple,
}


def get_engine(name: str, settings: Settings | None = None) -> ConversationEngine:
    try:
        factory = _ENGINES[name]
    except KeyError as error:
        known = ", ".join(sorted(_ENGINES))
        raise ValueError(f"unknown conversation engine: {name} (known: {known})") from error
    return factory(settings)


def available_engines() -> list[str]:
    return sorted(_ENGINES)


def get_persona_generator(name: str, settings: Settings | None = None) -> PersonaGenerator:
    if name == "template":
        return TemplatePersonaGenerator()
    if name == "claude":
        from sakini_worker.persona.claude import DEFAULT_MODEL, ClaudePersonaGenerator

        return ClaudePersonaGenerator(
            client=_claude_client(settings),
            model=(settings.persona_model if settings else None) or DEFAULT_MODEL,
        )
    raise ValueError(f"unknown persona generator: {name} (known: claude, template)")
