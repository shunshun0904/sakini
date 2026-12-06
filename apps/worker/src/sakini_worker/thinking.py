"""Claude に考えさせない（thinking を止める）ときの指定。モデルによって書き方が違う。

Haiku 5.5 は thinking={"type": "disabled"} で考えない。Sonnet 5.5 は disabled を受け付けず
（400 になる）、代わりに {"type": "between_tools"} を送る（考えずに答える。道具を使うときに書く
短い途中経過だけが thinking のブロックで返るが、ここでは道具を使わない。effort は high 以下で、
thinking にほかの項目を入れない）。between_tools は Sonnet 5.5 のほかのモデルでは 400 になる。
モデルを切り替えても呼び出しが止まらないように、考えない呼び出しはここで値を選ぶ（設計判断 218）。
"""

from __future__ import annotations

# disabled の代わりに between_tools を送るモデル（日付つきの版や @ の付いた名前も同じ）
BETWEEN_TOOLS_MODELS = ("claude-sonnet-5-5",)


def thinking_off(model: str) -> dict[str, str]:
    """model に考えさせないときの thinking の値。"""
    for base in BETWEEN_TOOLS_MODELS:
        if model == base or model.startswith((f"{base}-", f"{base}@")):
            return {"type": "between_tools"}
    return {"type": "disabled"}
