# Sakini のアプリ（Expo）

iOS と Android のアプリです。Expo SDK 58 と Expo Router（`src/app`）で作っています。
データは Web と同じ Supabase（RLS で本人の分だけ）、手続きは Web と同じ利用者向けAPI（`/api/*`、Bearer トークン）を使います。

## いまできること

- 登録・ログイン（メールに届く6桁の確認コード）
- ホーム：登録の状態、サービスの段階、AIマッチング・本マッチング・メッセージの件数
- アプリでまだ作っていない手続き（同意から あなたのAI まで、提案への返事、メッセージ、設定）は、アプリの中のブラウザで Web を開く
- ログアウト

ログインの状態は、端末の安全な保存先（iOS はキーチェーン、Android は Keystore）に保存します。

## 手元で動かす（Expo Go）

1. スマートフォンに Expo Go を入れる（App Store・Google Play）
2. ローカルの Supabase と Web を動かす（リポジトリの README の「はじめかた」）
3. `apps/mobile/.env` を作る（`pnpm setup:env` で作られる。なければ `.env.example` を写す）
   - 実機からは `127.0.0.1` や `localhost` に届かないので、PC の LAN の IP アドレス（例：`192.168.1.10`）に書き換える
   - 値はアプリに埋め込まれるので、秘密の値（secret キーなど）は入れない
4. `pnpm --filter @sakini/mobile start` を動かし、表示された QR コードを Expo Go（iPhone はカメラ）で読む
5. ログインの確認コードは、ローカルでは Mailpit（`http://<PC の IP>:54324`）で見られる

PC と同じ Wi-Fi につないでください。本番の Supabase と Web につなぐときは、`.env` を本番の URL（https）にします。

## コマンド

| コマンド                                 | 内容                                                         |
| ---------------------------------------- | ------------------------------------------------------------ |
| `pnpm --filter @sakini/mobile start`     | 開発サーバー（Expo Go で開く）                               |
| `pnpm --filter @sakini/mobile test`      | 単体テスト（jest-expo）                                      |
| `pnpm --filter @sakini/mobile lint`      | ESLint（Expo の推奨設定）                                    |
| `pnpm --filter @sakini/mobile typecheck` | TypeScript                                                   |
| `pnpm --filter @sakini/mobile export`    | iOS と Android のバンドルを作る（CI でも動かす。`dist/` へ） |

画面をブラウザで確かめたいときは、`pnpm --filter @sakini/mobile web`（開発用。利用者向けの Web は `apps/web`）。

## 公開する前に決めること

- バンドル ID（iOS の `ios.bundleIdentifier`、Android の `android.package`）。本番のドメインを逆にした形（例：`jp.example.sakini`）にし、一度公開したら変えない
- 配布の方法（EAS Build と EAS Submit など）と、Apple Developer Program・Google Play の開発者アカウント
- 有料会員の課金（設計判断 62：アプリでは各ストアの課金、Web は Stripe）

## 作り

| 場所                        | 中身                                                                                   |
| --------------------------- | -------------------------------------------------------------------------------------- |
| `src/app/`                  | 画面（`_layout.tsx` でログインの有無による出し分け、`login`・`verify`・`index`）       |
| `src/components/`           | 見た目の部品（`ui.tsx`）とホームの中身（`home-view.tsx`）                              |
| `src/lib/env.ts`            | 設定（`EXPO_PUBLIC_*`）の読み取りと確かめ                                              |
| `src/lib/secure-storage.ts` | ログインの状態の保存（SecureStore に分けて保存）                                       |
| `src/lib/supabase.ts`       | Supabase のクライアント（アプリが前面にある間だけ期限を延ばす）                        |
| `src/lib/api.ts`            | 利用者向けAPI のクライアント（Bearer トークン）                                        |
| `src/lib/home.ts`           | ホームのデータ（Web のホームと同じ数え方）                                             |
| `assets/`                   | アイコンと起動画面（Web のアイコン `apps/web/public/icons/sakini.svg` から作った PNG） |
