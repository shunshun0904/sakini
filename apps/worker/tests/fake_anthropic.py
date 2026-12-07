"""テスト用の偽の Anthropic クライアント（ネットワークを使わない）。

messages.create・messages.stream・messages.parse の呼び出しを記録し、決めておいた応答を返す
（stream は SDK と同じく with で開き、get_final_message で最後のメッセージを返す）。
"""

from collections.abc import Callable
from types import SimpleNamespace
from typing import Any


def usage(
    input_tokens: int = 100, output_tokens: int = 20, cache_write: int = 50, cache_read: int = 30
):
    return SimpleNamespace(
        input_tokens=input_tokens,
        output_tokens=output_tokens,
        cache_creation_input_tokens=cache_write,
        cache_read_input_tokens=cache_read,
    )


def text_response(text: str, stop_reason: str = "end_turn") -> SimpleNamespace:
    return SimpleNamespace(
        content=[SimpleNamespace(type="text", text=text)],
        stop_reason=stop_reason,
        usage=usage(),
    )


class FakeStream:
    """SDK の messages.stream の代わり（with で開き、get_final_message で最後のメッセージを
    返す）。"""

    def __init__(self, message: SimpleNamespace) -> None:
        self._message = message

    def __enter__(self) -> "FakeStream":
        return self

    def __exit__(self, *_exc: object) -> None:
        return None

    def get_final_message(self) -> SimpleNamespace:
        return self._message


class FakeMessages:
    def __init__(
        self,
        reply: Callable[[int, dict[str, Any]], SimpleNamespace] | None = None,
        judgments: list[Any] | None = None,
    ) -> None:
        self._reply = reply or (lambda n, _kwargs: text_response(f"発言{n}です。"))
        self._judgments = list(judgments or [])
        self.create_calls: list[dict[str, Any]] = []
        self.stream_calls: list[dict[str, Any]] = []
        self.parse_calls: list[dict[str, Any]] = []

    def _next_reply(self, kwargs: dict[str, Any]) -> SimpleNamespace:
        # 応答の番号は create と stream を通して数える
        return self._reply(len(self.create_calls) + len(self.stream_calls) - 1, kwargs)

    def create(self, **kwargs: Any) -> SimpleNamespace:
        self.create_calls.append(kwargs)
        return self._next_reply(kwargs)

    def stream(self, **kwargs: Any) -> FakeStream:
        self.stream_calls.append(kwargs)
        return FakeStream(self._next_reply(kwargs))

    def parse(self, **kwargs: Any) -> SimpleNamespace:
        self.parse_calls.append(kwargs)
        output = self._judgments.pop(0) if self._judgments else None
        if isinstance(output, SimpleNamespace):
            return output
        return SimpleNamespace(
            parsed_output=output, stop_reason="end_turn", usage=usage(200, 40, 0, 0)
        )


class FakeAnthropic:
    def __init__(self, messages: FakeMessages) -> None:
        self.messages = messages
