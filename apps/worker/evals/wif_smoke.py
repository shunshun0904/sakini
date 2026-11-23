"""GitHub Actions から Claude を呼べるかの確認（評価を動かす前に、1回だけ短く呼ぶ）。

  uv run python evals/wif_smoke.py

ワーカーが使うモデル（CONVERSATION_MODEL、既定は claude-haiku-5-5）に「Hello, Claude」を送り、
応答したモデルと使ったトークン数を表示する。費用はごくわずか。
"""

from __future__ import annotations

import os
import sys

from github_oidc import federated_client, missing_settings


def main() -> int:
    if missing := missing_settings():
        print(f"フェデレーションの設定が足りません：{', '.join(missing)}", file=sys.stderr)
        return 2
    model = os.environ.get("CONVERSATION_MODEL") or "claude-haiku-5-5"
    client = federated_client()
    message = client.messages.create(
        model=model,
        max_tokens=64,
        messages=[{"role": "user", "content": "Hello, Claude"}],
        thinking={"type": "disabled"},
    )
    text = next((block.text for block in message.content if block.type == "text"), "")
    print(f"要求したモデル：{model}／応答したモデル：{message.model}")
    print(
        f"トークン：入力 {message.usage.input_tokens}・出力 {message.usage.output_tokens}"
        f"（止まった理由：{message.stop_reason}）"
    )
    print(f"応答：{text}")
    return 0 if text else 1


if __name__ == "__main__":
    raise SystemExit(main())
