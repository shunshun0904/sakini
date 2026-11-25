"""Claude API が使えないとき（止まっている・混んでいる・鍵や残高の問題）を見分ける（設計判断 86）。

このときの失敗は、会話の内容のせいではないので、日次バッチは試した回数に数えずに翌日へ回す。
"""

from __future__ import annotations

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


def is_api_unavailable(exc: BaseException | None) -> bool:
    """Claude API が使えないための失敗か。LangGraph などが包んだ例外も、元をたどって見る。"""
    seen: set[int] = set()
    while exc is not None and id(exc) not in seen:
        seen.add(id(exc))
        if isinstance(exc, _UNAVAILABLE):
            return True
        # 残高（クレジット）が足りないときは 400 で返る
        if isinstance(exc, anthropic.BadRequestError) and "credit balance" in str(exc).lower():
            return True
        exc = exc.__cause__ or exc.__context__
    return False
