"""評価の費用の計算（会話の評価 conversation と、AIとの会話の評価 ai_chat で共有する）。

料金は Claude Haiku 5.5 の公開価格（100万トークンあたりの米ドル。
プロンプトが10万トークン以下のときの値）。キャッシュの書き込みは入力の1.25倍、読み込みは0.1倍。
料金が分からないモデルの費用は None（「測っていない」）。
"""

from __future__ import annotations

from typing import Any

PRICES_PER_MTOK = {"claude-haiku-5-5": (0.10, 0.50)}


def price_of(model: str | None) -> tuple[float, float] | None:
    if not model:
        return None
    for base, price in PRICES_PER_MTOK.items():
        if model == base or model.startswith(base + "-") or model.startswith(base + "@"):
            return price
    return None


def cost_usd(model: str | None, usage: dict[str, Any] | None) -> float | None:
    """使ったトークン数の費用。モデルの料金が分からなければ None（「測っていない」）。"""
    price = price_of(model)
    if price is None or not usage:
        return None
    unit_in, unit_out = price[0] / 1_000_000, price[1] / 1_000_000
    return (
        usage.get("input_tokens", 0) * unit_in
        + usage.get("cache_creation_input_tokens", 0) * unit_in * 1.25
        + usage.get("cache_read_input_tokens", 0) * unit_in * 0.1
        + usage.get("output_tokens", 0) * unit_out
    )
