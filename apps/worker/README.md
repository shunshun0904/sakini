# サキニ Python ワーカー

LLM を呼ぶ処理（会話エンジン、ペルソナ生成）と日次バッチを集めたサービスです。Cloud Run で動かし、
内部API（FastAPI）と日次バッチ（Cloud Run Jobs）を同じコードから提供します。

| 入口 | 起動方法 | 用途 |
| --- | --- | --- |
| 内部API | `uvicorn sakini_worker.api:app` | Next.js のサーバーから共有シークレット付きで呼ぶ |
| 日次バッチ | `python -m sakini_worker.batch` | Cloud Scheduler が毎晩 Cloud Run Jobs として起動 |

## いまの実装（M1）

- 会話エンジンの境界（`engine/base.py`）：設計書のとおり「ペルソナ2つ → 会話ログと双方の判定」
- 仮の会話エンジン `mock`（LLM を使わない。同じ入力からは同じ結果）
- テンプレートによるペルソナ生成（`persona/template.py`）
- 譲れない条件の突き合わせ（`compatibility.py`）、連絡先の検出（`safety.py`）
- 日次バッチは対象者の数を数えるだけ（候補選定・会話・判定・提案は M3）

LLM 事業者が決まったら、`engine/` に新しいエンジンを追加して `engine/registry.py` に登録し、
環境変数 `CONVERSATION_ENGINE` で切り替えます。API とバッチは変更しません。

## 開発

```bash
uv sync
uv run pytest
uv run ruff check src tests
uv run uvicorn sakini_worker.api:app --reload --port 8000   # .env を読む
```

質問票の定義は `packages/shared`（TypeScript）が正です。変更したら
`pnpm --filter @sakini/shared export:questionnaire` で `persona/questionnaire.json` を更新します。
