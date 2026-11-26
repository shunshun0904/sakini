# サキニ

AIエージェント同士が利用者の代わりに先に会話し、双方が相性ありと判定した相手だけを提案するサービスです。
キャッチコピーは「次世代マッチングアプリ」（トップの見出しは「出会う前に、AIどうしが話しておく。」）。初回リリースは全国向け・スマホのブラウザ向けのWebアプリです（女性は無料、男性・その他は本マッチング後のメッセージが有料会員）。

設計の根拠は「サキニ サービス設計書」です。このリポジトリでは、設計書のマイルストーン **M1（基盤）**、
**M2（エージェント）**、**M3（マッチング）** を実装しています。
設計書との対応と、設計書から追加・変更した点は [docs/architecture.md](docs/architecture.md) にまとめています。

## 構成

```
apps/
  web/          Next.js 16（App Router）。画面、利用者向けAPI、管理画面。AWS の ECS で動かす
  worker/       Python（FastAPI）。会話エンジン、ペルソナ生成、日次バッチ。AWS の ECS で動かす
  mobile/       Expo（iOS・Android のアプリ）。いまはログインとホームまで
packages/
  shared/       Web とアプリで共有する定数・入力スキーマ・質問票・画面遷移の判定・DB型
  api-client/   利用者向けAPIの型付きクライアント（Web は Cookie、Expo は Bearer トークン）
supabase/
  migrations/   DB（24テーブル、RLS、関数、Storage）
  tests/        pgTAP による RLS と関数のテスト
  templates/    ログイン用メールのテンプレート
infra/
  terraform/    本番の AWS の構成（bootstrap：状態の置き場所、app：VPC・ECS・ロードバランサー・WAF・SES など）
scripts/        環境変数の作成、DBテストの実行
```

スマホアプリ（`apps/mobile`）は `packages/shared` と `packages/api-client` をそのまま使います。動かし方は [apps/mobile/README.md](apps/mobile/README.md) にあります。

## 必要なもの

- Node.js 22 以上、pnpm 10
- Python 3.12 以上、[uv](https://docs.astral.sh/uv/)
- Docker（ローカルの Supabase を動かすため）

## はじめかた（ローカル）

```bash
pnpm install
pnpm db:start            # ローカルの Supabase を起動（初回はイメージの取得に時間がかかる）
pnpm setup:env           # Supabase の値から apps/web/.env.local と apps/worker/.env を作る
(cd apps/worker && uv sync)

pnpm --filter @sakini/worker dev   # ワーカー（http://127.0.0.1:8000）
pnpm --filter @sakini/web dev      # Web（http://localhost:3000）
pnpm --filter @sakini/mobile start # アプリ（Expo Go で QR コードを読む。apps/mobile/README.md）
```

- ログイン用のメールは Mailpit（http://127.0.0.1:54324 ）で確認できます。
- 管理画面（/admin）を使うには、運営者ロールを付けます：
  `pnpm --filter @sakini/web operator:create ops@example.com`（付けた後にログインし直す）
- `supabase start` が `public.ecr.aws` からイメージを取れない環境では、
  `SUPABASE_INTERNAL_IMAGE_REGISTRY=docker.io pnpm db:start` で Docker Hub から取得できます。

## テスト

| コマンド                        | 内容                                                                                      |
| ------------------------------- | ----------------------------------------------------------------------------------------- |
| `pnpm test`                     | ユニットテスト（共有パッケージ、APIクライアント、Web、ワーカー、アプリ）                  |
| `pnpm lint` / `pnpm typecheck`  | ESLint・Ruff / TypeScript                                                                 |
| `pnpm db:test`                  | pgTAP で RLS と関数をテスト（`pnpm db:test:psql` は Docker イメージを使わず psql で実行） |
| `pnpm --filter @sakini/web e2e` | Playwright の E2E（ローカルの Supabase とビルド済みの Web が必要）                        |
| `pnpm security:check`           | 手元の脆弱性診断（秘密の値・Terraform・アプリ・権限・ZAP。`docs/security-self-check.md`） |

E2E では、登録から運営による年齢確認の承認、ホームに入るまで（M1 の関門）と、日次バッチから AIマッチング・本マッチング・メッセージ（有料会員の制限を含む）・通報・利用停止まで（M3）を、スマホ幅のブラウザで通しで確かめます。
`SCREENSHOTS_DIR=./screenshots` を付けて実行すると、主要画面のスクリーンショットも撮ります。

## よく使うコマンド

| コマンド                                            | 内容                                                                     |
| --------------------------------------------------- | ------------------------------------------------------------------------ |
| `pnpm db:reset`                                     | マイグレーションを最初から適用し直す                                     |
| `pnpm db:types`                                     | DB から TypeScript の型を生成（`packages/shared/src/database.types.ts`） |
| `pnpm --filter @sakini/shared export:questionnaire` | 質問票の定義をワーカー用の JSON に書き出す                               |
| `pnpm --filter @sakini/worker batch`                | 日次バッチを手動で実行（候補選定・会話・判定・提案の作成と通知）         |
| `pnpm --filter @sakini/worker notify:messages`      | 未読のメッセージのメール通知を手動で実行（15分読まれていない分）         |
| `pnpm --filter @sakini/worker notify:ops`           | 運営への通知（通報の急増・審査の滞留）を手動で実行                       |

## 本番環境

手順は [docs/deployment.md](docs/deployment.md) にまとめています（Supabase・AWS（Terraform・SES・GitHub Actions からのデプロイ）・運営者の作成・公開前の確認）。
本番の Supabase（東京）は作成済みで、最初の3つのマイグレーションを適用済みです。残りは、オーナーのパソコンから `pnpm exec supabase db push --remote` で適用します（手順と準備は `docs/deployment.md` の「2. Supabase」）。
設計書の「公開前チェックリスト」（届出、規約、審査体制など）も合わせて進めます。
出会い系サイト規制法と電気通信事業法の届出、特定商取引法の表記の準備は [docs/filings.md](docs/filings.md) にまとめています。

## 開発の進み具合

| マイルストーン                                                                  | 状態                                                                  |
| ------------------------------------------------------------------------------- | --------------------------------------------------------------------- |
| M1 基盤（登録・同意・年齢確認・質問票・待機リスト・退会・年齢確認の審査）       | 実装済み・E2E で確認済み                                              |
| M2 エージェント（ペルソナ生成とサンプル会話、会話エンジン簡易版 v0.1）          | 実装済み（Claude Haiku 5.5）。評価セットで実物の Claude を確認済み    |
| M3 マッチング（日次バッチ・提案・回答・メッセージ・通報・ブロック・写真の確認） | 実装済み・E2E で確認済み（会話エンジンは mock で確認）                |
| 料金（女性は無料、男性・その他はメッセージが有料会員）と料金プランのページ      | 実装済み・E2E で確認済み（Stripe の実際の決済は、キーの設定後に確認） |
| 友だち紹介（招待リンク・招待コード、両方に特典、月5人まで）                     | 実装済み・E2E で確認済み（Stripe への適用は、キーの設定後に確認）     |
| サービスの段階（事前登録 → β版は全員がすべて無料 → 正式公開）と、運営の切り替え | 実装済み・E2E で確認済み                                              |
| 登録時の顔認証（指定のポーズの自撮りを書類と一緒に提出し、運営が目視で照合）    | 実装済み・E2E で確認済み                                              |
| プロフィールの充実度（写真は男女とも任意。写真と入力を勧めるメーターと案内）    | 実装済み・E2E で確認済み                                              |
| 質問票を直したら、あなたのAIを作り直す（編集を終えたとき＋夜のバッチ）          | 実装済み・E2E で確認済み                                              |
| 写真の位置情報（EXIF）を、運営の承認のときに消す                                | 実装済み・E2E で確認済み                                              |
| 運営者の二要素認証（認証アプリ）                                                | 実装済み・E2E で確認済み                                              |
| エラー監視（Sentry）と死活監視の窓口                                            | 実装済み（DSN の設定後に有効）                                        |
| スマホアプリ（Expo）：土台・ログイン（6桁のコード）・ホーム                     | 実装済み（単体テストと iOS・Android のバンドルの作成を CI で確認）    |
| メッセージのメール通知（15分読まれなかったら1回、読むまで次は送らない）         | 実装済み（pgTAP・単体テストと、ローカルで送信まで確認）               |
