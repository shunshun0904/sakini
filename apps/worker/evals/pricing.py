"""評価の費用の計算（会話の評価 conversation、AIとの会話の評価 ai_chat、
安全の確かめの評価 safety で共有する）。

料金はモデルごとの公開価格（100万トークンあたりの米ドル。Haiku 5.5 はプロンプトが10万トークン以下の
ときの値）。キャッシュから読んだ入力の値段はモデルで違う（Haiku 5.5 は入力の0.1倍、Sonnet 5.5 は
0.05倍）。キャッシュの書き込みは、どちらも入力の1.25倍（5分の保持）。
料金が分からないモデルの費用は None（「測っていない」）。
"""

from __future__ import annotations

from typing import Any

# モデル：（入力、出力、キャッシュから読んだ入力）
PRICES_PER_MTOK: dict[str, tuple[float, float, float]] = {
    "claude-haiku-5-5": (0.10, 0.50, 0.01),
    # 評価で比べる候補（設計判断 218）
    "claude-sonnet-5-5": (2.00, 10.00, 0.10),
}
# キャッシュの書き込み（5分の保持）は入力の何倍か
CACHE_WRITE_FACTOR = 1.25


def price_of(model: str | None) -> tuple[float, float, float] | None:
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
    unit_in, unit_out, unit_read = (value / 1_000_000 for value in price)
    return (
        usage.get("input_tokens", 0) * unit_in
        + usage.get("cache_creation_input_tokens", 0) * unit_in * CACHE_WRITE_FACTOR
        + usage.get("cache_read_input_tokens", 0) * unit_read
        + usage.get("output_tokens", 0) * unit_out
    )
