"""GitHub Actions から Claude を呼べるかの確認（評価を動かす前に、1回だけ短く呼ぶ）。

  uv run python evals/wif_smoke.py

ワーカーが使うモデル（CONVERSATION_MODEL、既定は claude-haiku-5-5。ワークフローの eval では、
その実行で使うモデル）に「Hello, Claude」を送り、応答したモデルと使ったトークン数を表示する。
費用はごくわずか。
認証に失敗したときに原因を見つけられるよう、先に GitHub の OIDC トークンの中身
（鍵ではない項目だけ）と、Claude に送る ID を表示する。トークンそのものは表示しない。
"""

from __future__ import annotations

import os
import sys

import anthropic
from github_oidc import (
    AUDIENCE,
    OPTIONAL_ENV,
    REQUIRED_ENV,
    describe_identity_token,
    federated_client,
    fetch_github_oidc_token,
    missing_settings,
)

from sakini_worker.thinking import thinking_off


def show_identity() -> None:
    print(f"GitHub の OIDC トークンの中身（audience に {AUDIENCE} を指定して取得）：")
    for key, value in describe_identity_token(fetch_github_oidc_token()).items():
        print(f"  {key}: {value}")
    print("Claude に送る ID：")
    for name in (*REQUIRED_ENV, *OPTIONAL_ENV):
        print(f"  {name}: {os.environ.get(name) or '（なし）'}")


def main() -> int:
    # 表示とエラーの順番がログで入れ替わらないよう、1行ごとに書き出す
    sys.stdout.reconfigure(line_buffering=True)  # type: ignore[union-attr]
    if missing := missing_settings():
        print(f"フェデレーションの設定が足りません：{', '.join(missing)}", file=sys.stderr)
        return 2
    show_identity()
    model = os.environ.get("CONVERSATION_MODEL") or "claude-haiku-5-5"
    client = federated_client()
    try:
        message = client.messages.create(
            model=model,
            max_tokens=64,
            messages=[{"role": "user", "content": "Hello, Claude"}],
            # 考えさせない（モデルで書き方が違う。Sonnet 5.5 は between_tools）
            thinking=thinking_off(model),
        )
    except anthropic.WorkloadIdentityError as exc:
        print(
            f"Claude のトークンに交換できませんでした（HTTP {exc.status_code}、"
            f"request_id {exc.request_id}）：{exc.body}",
            file=sys.stderr,
        )
        print(
            "上のトークンの中身（iss・aud・sub など）と送った ID を、Claude Console の"
            "フェデレーションのルールの条件と見比べてください。外れた条件は、"
            "Console の Workload identity のページの認証の記録に出ます。",
            file=sys.stderr,
        )
        return 1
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
