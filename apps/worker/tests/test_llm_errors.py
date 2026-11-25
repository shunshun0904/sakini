"""Claude API が使えないための失敗かを見分ける（設計判断 86）。"""

import anthropic
import httpx

from sakini_worker.llm_errors import is_api_unavailable

REQUEST = httpx.Request("POST", "https://api.anthropic.com/v1/messages")


def status_error(cls: type[anthropic.APIStatusError], code: int, message: str = "error"):
    return cls(message, response=httpx.Response(code, request=REQUEST), body=None)


def test_outages_and_key_problems_are_unavailable() -> None:
    assert is_api_unavailable(anthropic.APIConnectionError(request=REQUEST))
    assert is_api_unavailable(anthropic.APITimeoutError(request=REQUEST))
    assert is_api_unavailable(status_error(anthropic.RateLimitError, 429))
    assert is_api_unavailable(status_error(anthropic.InternalServerError, 500))
    assert is_api_unavailable(status_error(anthropic.AuthenticationError, 401))
    assert is_api_unavailable(
        status_error(anthropic.BadRequestError, 400, "Your credit balance is too low")
    )


def test_wrapped_errors_are_followed() -> None:
    try:
        try:
            raise anthropic.APIConnectionError(request=REQUEST)
        except anthropic.APIConnectionError as inner:
            raise RuntimeError("graph failed") from inner
    except RuntimeError as outer:
        assert is_api_unavailable(outer)


def test_other_errors_are_not_unavailable() -> None:
    assert not is_api_unavailable(status_error(anthropic.BadRequestError, 400, "invalid model"))
    assert not is_api_unavailable(ValueError("judgment missing"))
    assert not is_api_unavailable(None)
