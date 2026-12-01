# サキニ（開発メモ）

AIエージェント代理マッチングのサービス。仕様の根拠は「サキニ サービス設計書」、実装との対応は `docs/architecture.md`。

## 構成

- `apps/web`：Next.js 16（App Router）。**この版は破壊的変更がある**（middleware は `proxy.ts`、
  `cookies()` や `params` は非同期など）。コードを書く前に `apps/web/node_modules/next/dist/docs/` の該当ガイドを読む
- `apps/worker`：Python（uv、FastAPI）。会話エンジンの境界は `engine/base.py`。本番は `simple`（Claude）と人物像の `claude`、
  開発とテストの既定は仮の `mock`・`template`（`APP_ENV=production` では仮の実装で起動しない）
- `apps/mobile`：Expo SDK 58（Expo Router、`src/app`）。テストは jest-expo（RNTL 14 は `render` と `fireEvent` が非同期）。
  `process.env.EXPO_PUBLIC_*` はその形のまま書かないと埋め込まれない。パッケージを足すときは SDK 58 に合う版にする
- `packages/shared`：Web・Expo・サーバーで共有。DOM や Node.js に依存するコードを入れない
- `packages/api-client`：利用者向けAPIのクライアント（Cookie と Bearer の両対応）
- `supabase/`：マイグレーション、pgTAP テスト、メールテンプレート
- `infra/terraform`：本番の AWS（ECS・ロードバランサー・WAF・SES・通知など）。`.github/workflows`：CI と AWS へのデプロイ

## 守ること

- 画面の文言・コメント・ドキュメントは日本語
- DB を変えたらマイグレーションを追加し、`pnpm db:types` で型を更新、RLS は pgTAP のテストを足す
- RLS ポリシー名は英語の短い識別子（63バイト以内）にし、日本語の説明は `comment on policy` で付ける
- service role（`createSupabaseAdminClient`）は、本人のクライアントで足りないときだけ、`apps/web/eslint.config.mjs` の
  `SUPABASE_ADMIN_FILES` のファイルで使い、使う前に必ず利用者の認証と権限を確かめる（設計判断 152。ESLint で止めている）
- 回数制限の名前を足す・上限を変えるときは、マイグレーションで `private.rate_limit_rules` を変える（`lib/rate-limit.ts`）
- 利用者向けAPIは `withErrorHandling` で包み、入力は `@sakini/shared` の zod スキーマで検証する
- 質問票の定義を変えたら `pnpm --filter @sakini/shared export:questionnaire` でワーカー用 JSON を更新する
  （有料会員の料金 `MEMBERSHIP_PLANS` を変えたら `export:membership-plans` も）
- アプリの色は `@/theme` の `useColors`・`makeStyles` から、文字は `@/components/text` の `Text` を使う（明暗の両方。
  React Native の `Text` を直に使うとダークモードで黒くなる。ESLint で止めている。設計判断 117）
- アプリ（`apps/mobile`）から、支払いへ行き着く Web（ログイン後の画面・料金プラン）を開かない。Web を開くのは
  `openWebPage`（規約などを `?view=app` で開く）だけ（設計判断 70。型と ESLint で止めている）

## コマンド

- `pnpm db:start`（取得できない環境では `SUPABASE_INTERNAL_IMAGE_REGISTRY=docker.io` を付ける）、`pnpm setup:env`
- `pnpm turbo run lint typecheck test`、`pnpm db:test`（または `pnpm db:test:psql`）
- E2E：`pnpm --filter @sakini/web build && pnpm --filter @sakini/web e2e`
- アプリ：`pnpm --filter @sakini/mobile start`（Expo Go）、`pnpm --filter @sakini/mobile export`（iOS・Android のバンドル）
