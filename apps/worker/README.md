# サキニ Python ワーカー

LLM を呼ぶ処理（会話エンジン、ペルソナ生成）と日次バッチを集めたサービスです。Cloud Run で動かし、
内部API（FastAPI）と日次バッチ（Cloud Run Jobs）を同じコードから提供します。

| 入口 | 起動方法 | 用途 |
| --- | --- | --- |
| 内部API | `uvicorn sakini_worker.api:app` | Next.js のサーバーから共有シークレット付きで呼ぶ |
| 日次バッチ | `python -m sakini_worker.batch` | Cloud Scheduler が毎晩 Cloud Run Jobs として起動 |

## 会話エンジンとペルソナ生成

| 設定 | 値 | 内容 |
| --- | --- | --- |
| `CONVERSATION_ENGINE` | `simple` | 設計書の簡易版 v0.1。LangGraph で agent_a と agent_b を交互に呼び、judge_a と judge_b が構造化出力で判定する。Claude は公式 SDK（anthropic）で呼ぶ |
| | `mock` | LLM を使わない仮のエンジン（テストとローカル開発用、同じ入力からは同じ結果） |
| `PERSONA_GENERATOR` | `claude` | 質問票から人物像の文章を Claude で書く。譲れない条件と話し方はコードで決める |
| | `template` | テンプレートで人物像の文章を作る（LLM を使わない） |
| `CONVERSATION_MODEL` / `JUDGE_MODEL` / `PERSONA_MODEL` | `claude-haiku-5-5` | 使うモデル。設定だけで切り替えられる |
| `ANTHROPIC_API_KEY` | | Claude の API キー（`.env` に書くか、環境変数で渡す） |

- 会話の各発言は思考なし（`thinking: disabled`）で、プロンプトキャッシュを使う
- 判定は、指示に減点基準（譲れない条件の不一致は即NG、話題が広がらない、価値観の衝突）を明記し、
  譲れない条件の衝突はコードでも必ず NG にする。score が閾値未満なら NG
- 会話ログは保存前に連絡先（電話・メール・SNS・URL）を検査し、見つかればセッションを破棄する
- 全セッションに engine_name、engine_version、トークン数を記録する
- 実物の Claude を呼ぶテストは、費用がかかるため明示したときだけ動く：
  `RUN_LIVE_LLM_TESTS=1 ANTHROPIC_API_KEY=... uv run pytest tests/test_live_claude.py -s`

## 開発

```bash
uv sync
uv run pytest
uv run ruff check src tests
uv run uvicorn sakini_worker.api:app --reload --port 8000   # .env を読む
```

質問票の定義は `packages/shared`（TypeScript）が正です。変更したら
`pnpm --filter @sakini/shared export:questionnaire` で `persona/questionnaire.json` を更新します。
