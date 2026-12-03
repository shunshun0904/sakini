"""Claude API が使えないとき（止まっている・混んでいる・鍵や残高の問題）を見分ける（設計判断 86）。

このときの失敗は、会話の内容のせいではないので、日次バッチは試した回数に数えずに翌日へ回す。
そのうち、月の支払い上限に当たったときは、運営へのメールを分ける（設計判断 154）。
"""

from __future__ import annotations

from collections.abc import Iterator

import anthropic

# 接続できない・時間切れ（APITimeoutError を含む）、混雑（429）、Anthropic 側の障害（500 以上。
# 529 の OverloadedError を含む）、API キーや権限の問題（401・403）
_UNAVAILABLE: tuple[type[BaseException], ...] = (
    anthropic.APIConnectionError,
    anthropic.RateLimitError,
    anthropic.InternalServerError,
    anthropic.AuthenticationError,
    anthropic.PermissionDeniedError,
)


def _chain(exc: BaseException | None) -> Iterator[BaseException]:
    """例外と、その元（LangGraph などが包んだもの）を順にたどる。"""
    seen: set[int] = set()
    while exc is not None and id(exc) not in seen:
        seen.add(id(exc))
        yield exc
        exc = exc.__cause__ or exc.__context__


def is_api_unavailable(exc: BaseException | None) -> bool:
    """Claude API が使えないための失敗か。LangGraph などが包んだ例外も、元をたどって見る。"""
    for error in _chain(exc):
        if isinstance(error, _UNAVAILABLE):
            return True
        # 残高（クレジット）が足りないときは 400 で返る
        if isinstance(error, anthropic.BadRequestError) and "credit balance" in str(error).lower():
            return True
    return False


def is_spend_limit_reached(exc: BaseException | None) -> bool:
    """利用の段階ごとの月の支払い上限に当たったか（429。is_api_unavailable にも含まれる）。

    当たると、上限が上がらない限り、翌月1日 0:00 UTC（日本時間 9:00）まで、やり直しても通らない。
    SDK は応答の error.details.error_code（enforced_spend_limit_reached）を見て、この型で返す。
    """
    return any(isinstance(error, anthropic.EnforcedSpendLimitReachedError) for error in _chain(exc))
