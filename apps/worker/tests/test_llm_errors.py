"""Claude API が使えないための失敗かを見分ける（設計判断 86）。

月の支払い上限に当たったかも見分ける（設計判断 154）。
"""

import anthropic
import httpx
import httpx2
import pytest

from sakini_worker.llm_errors import is_api_unavailable, is_spend_limit_reached

REQUEST = httpx.Request("POST", "https://api.anthropic.com/v1/messages")

# 段階ごとの月の支払い上限に当たったときの応答（Claude API の資料の Rate limits にある形）
SPEND_LIMIT_BODY = {
    "type": "error",
    "error": {
        "type": "rate_limit_error",
        "message": "monthly spend limit reached",
        "details": {"error_code": "enforced_spend_limit_reached"},
    },
}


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
            raise RuntimeError("engine failed") from inner
    except RuntimeError as outer:
        assert is_api_unavailable(outer)


def test_other_errors_are_not_unavailable() -> None:
    assert not is_api_unavailable(status_error(anthropic.BadRequestError, 400, "invalid model"))
    assert not is_api_unavailable(ValueError("judgment missing"))
    assert not is_api_unavailable(None)


def spend_limit_error() -> anthropic.EnforcedSpendLimitReachedError:
    return anthropic.EnforcedSpendLimitReachedError(
        "spend limit", response=httpx.Response(429, request=REQUEST), body=SPEND_LIMIT_BODY
    )


def test_spend_limit_is_told_apart_from_other_429s() -> None:
    assert is_spend_limit_reached(spend_limit_error())
    # 使えない失敗の一部なので、日次バッチはこれまでどおり翌日へ回す
    assert is_api_unavailable(spend_limit_error())
    # ふつうの混雑や、急に増えたときの制限（ramp limit）は、少し待てば通るので分けない
    assert not is_spend_limit_reached(status_error(anthropic.RateLimitError, 429))
    assert not is_spend_limit_reached(status_error(anthropic.RampLimitExceededError, 429))
    assert not is_spend_limit_reached(anthropic.APIConnectionError(request=REQUEST))
    assert not is_spend_limit_reached(ValueError("judgment missing"))
    assert not is_spend_limit_reached(None)


def test_wrapped_spend_limit_is_followed() -> None:
    try:
        try:
            raise spend_limit_error()
        except anthropic.RateLimitError as inner:
            raise RuntimeError("engine failed") from inner
    except RuntimeError as outer:
        assert is_spend_limit_reached(outer)


def test_sdk_raises_the_spend_limit_type_from_the_response() -> None:
    """実際の 429 の応答から、SDK が月の支払い上限の型で返すことを確かめる。

    見分け方は SDK の型に頼っているので、SDK を上げたときにも変わっていないかを見張る。
    """

    def reply(request: httpx2.Request) -> httpx2.Response:
        return httpx2.Response(429, json=SPEND_LIMIT_BODY)

    client = anthropic.Anthropic(
        api_key="test",
        max_retries=0,
        http_client=httpx2.Client(transport=httpx2.MockTransport(reply)),
    )
    with pytest.raises(anthropic.RateLimitError) as caught:
        client.messages.create(
            model="claude-haiku-5-5",
            max_tokens=10,
            messages=[{"role": "user", "content": "こんにちは"}],
        )
    assert is_spend_limit_reached(caught.value)
