"""会話エンジンの登録。研究開発で作ったエンジンはここに追加し、CONVERSATION_ENGINE で切り替える。

全セッションに engine_name と engine_version を記録するので、同じペルソナの組で新旧エンジンを
再実行して比較できる。
"""

from collections.abc import Callable

from sakini_worker.engine.base import ConversationEngine
from sakini_worker.engine.mock import MockEngine

_ENGINES: dict[str, Callable[[], ConversationEngine]] = {
    "mock": MockEngine,
}


def get_engine(name: str) -> ConversationEngine:
    try:
        factory = _ENGINES[name]
    except KeyError as error:
        known = ", ".join(sorted(_ENGINES))
        raise ValueError(f"unknown conversation engine: {name} (known: {known})") from error
    return factory()


def available_engines() -> list[str]:
    return sorted(_ENGINES)
