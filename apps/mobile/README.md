# Sakini のアプリ（Expo）

iOS と Android のアプリです。Expo SDK 58 と Expo Router（`src/app`）で作っています。
データは Web と同じ Supabase（RLS で本人の分だけ）、手続きは Web と同じ利用者向けAPI（`/api/*`、Bearer トークン）を使います。

## いまできること

- 登録・ログイン（メールに届く8桁の確認コード。Google Play の審査用アカウントだけ、「審査用のログイン」からパスワードで入る）
- ホーム：登録の状態、サービスの段階、AIマッチング・本マッチング・メッセージの件数
- 登録の手続き：同意（招待コード）、お住まいの都道府県（提供エリアの外は待機リスト）、年齢確認（書類の画像と、カメラで撮る自撮り。審査の状況、却下されたときの出し直し）、質問票と写真、あなたのAI（サンプル会話つき。AI の内容の報告）
- お相手：AIマッチングしたお相手の一覧とプロフィール、「見送る／いいね」（本人らしさの評価つき）、本マッチングのお知らせ、通報（種類を選ぶ）・ブロック、AI の内容の報告
- さがす：毎晩のバッチが選んだ、互いの条件に合う人の一覧（ぼかした写真・ニックネーム・年齢・居住地・AI がまとめた紹介文の冒頭など）、年齢と居住地での絞り込み、お相手を選ぶ（無料は1日3人。その日に初めて開くとログインボーナスが1人分たまり、7人分まで）、選んだお相手（設計判断 122・123）
- メッセージ：本マッチングしたお相手との一覧とやり取り（リアルタイムで届く、既読、運営の非表示の表示）。読む・送る権利がない人には鍵の画面だけを出す（料金・申し込みは出さない。設計判断 71）
- 設定：メール通知、お相手探しのお休み、さがすに出るか、プロフィールの変更（質問票と写真、あなたのAI、お住まいの地域）、規約などの表示、ログアウト、退会

## カメラと写真（設計判断 72）

- 書類とプロフィール写真は撮影かアルバムから、顔認証の自撮りはその場でカメラで撮ったものだけを受け付ける
- アルバムからは端末の写真選択（Android の写真選択の画面）で選ぶので、写真の権限（`READ_MEDIA_IMAGES`）は使わない。カメラの権限は撮るときに初めて求める。マイクの権限は使わないので外している（`app.json` の `expo-image-picker` の設定）
- 送る前に、端末で長い辺を縮めて JPEG に書き出す（`src/lib/images.ts`。位置情報などのメタデータは書き出さない）。React Native では Blob での送信がうまく動かないため、Base64 を ArrayBuffer に直して Storage へ送る

## 位置情報（設計判断 118）

- 設定の「位置情報（おおよその場所）」で、説明を読んで同意したときだけ、端末に位置情報の許可を求める（`src/components/location-section.tsx`）
- 求めるのは「おおよその位置」（`ACCESS_COARSE_LOCATION`）だけ。正確な位置・バックグラウンドの権限は `app.json` の `android.blockedPermissions` で外している
- 取った場所は、その場で約2km四方のマスの番号に丸めて送る（`src/lib/location.ts`。正確な緯度・経度は送らない）。アプリを開いたとき、許可が出ていて12時間より古ければ更新する
- iOS（保留中）は、許可の画面の文言（`NSLocationWhenInUseUsageDescription`）と、既定をおおよその位置にする設定（`NSLocationDefaultAccuracyReduced`）を入れてある

## 支払いへ行き着く Web を開かない（設計判断 70）

ストアの決まりで、アプリからストアの課金以外の支払い（Web の Stripe）へ導けません。リンク先のページから支払いに行き着くのも不可です。そのため次のようにしています。

- Web を開くのは `src/lib/web.ts` の `openWebPage` だけ。開けるのは規約・プライバシーポリシー・運営者情報・お問い合わせ・安全への取り組み・アカウントの削除で、上下のメニュー（料金プランへのリンク）を出さない `?view=app` の表示で開く
- ログイン後の Web（ホーム・提案・メッセージ・マイページ・登録の手続き）は開かない
- アプリの API クライアント（`src/lib/api.ts`）には、有料会員の申し込みとお支払いの管理（`billing`）を入れない。呼ぼうとすると型チェックで止まる
- ESLint で、`expo-web-browser` を web.ts の外で読み込むことと、`Linking.openURL`・`PATHS.pricing`・`PATHS.commerce`・`PATHS.mypage` を止める
- 有料会員の申し込みは、Google Play の定期購入だけ（`src/lib/store-billing.ts`。expo-iap。設計判断 106）。メッセージの鍵の画面に
  「有料会員になる」を出し、購入トークンをサーバーに送って確かめてもらう（アプリでは承認しない）。設定には、この端末の Google
  アカウントで定期購入を持っているときだけ「Google Play の定期購入を管理」を出す。ネイティブのモジュールが要るので、Expo Go と
  Web 版では出ない（EAS Build で作ったアプリで動く）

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

## 試験用のアプリと更新（EAS Build・EAS Update。設計判断 200）

本番につながる試験用の Android のアプリを EAS Build で作り、main に入ったコミットを EAS Update で届けます。
オーナーの準備と運用は `docs/deployment.md` の 3.15 にあります。

- ビルドの設定（`eas.json`）：`preview` は端末に直接入れる APK、`production` は Google Play に載せる AAB。どちらも EAS の環境
  `production` の値で作り、チャンネル `production` の更新を受け取る。GitHub の Actions → EAS Build で作る（main だけ）
- 更新：Deploy to AWS が画面を入れ替えたあとに、`.github/workflows/eas-update.yml` が同じコミットの JavaScript を出す。
  届くのは `app.json` の `version` が同じビルドだけ（`runtimeVersion` の `policy` が `appVersion`）
- ネイティブの部分の見張り：ネイティブの部分（ネイティブのモジュールとその版・`app.json` のネイティブの設定・アイコンなど）の
  指紋を `native-fingerprint.json` に残し、CI の `native:check` で比べる。変えたら `version` を上げ、`native:record` で記録を
  書き直して、アプリを作り直す（`scripts/native-fingerprint.js`）
- アプリが読む値（`EXPO_PUBLIC_*`）は、更新が届くと、更新を出した時の EAS の値に替わる。Firebase を使うかは、動いているときに
  設定ファイルのあるビルドかで決める（`src/lib/firebase-analytics.ts`。`extra` は更新で替わるので使わない）
- 設定の画面のいちばん下に、動いているアプリの版と更新の日時を出す（`src/lib/app-update.ts`）
- 更新とビルドの前に、EAS の環境にアプリが読む値がそろっているかを確かめる（`scripts/check-eas-env.js`）。EAS Build で
  プロジェクト ID がないときは、`app.config.ts` がビルドを止める

## コマンド

| コマンド                                     | 内容                                                                     |
| -------------------------------------------- | ------------------------------------------------------------------------ |
| `pnpm --filter @sakini/mobile start`         | 開発サーバー（Expo Go で開く）                                           |
| `pnpm --filter @sakini/mobile test`          | 単体テスト（jest-expo）                                                  |
| `pnpm --filter @sakini/mobile lint`          | ESLint（Expo の推奨設定）                                                |
| `pnpm --filter @sakini/mobile typecheck`     | TypeScript                                                               |
| `pnpm --filter @sakini/mobile export`        | iOS と Android のバンドルを作る（CI でも動かす。`dist/` へ）             |
| `pnpm --filter @sakini/mobile native:check`  | ネイティブの部分が記録と同じかを確かめる（CI でも動かす。設計判断 200）  |
| `pnpm --filter @sakini/mobile native:record` | `app.json` の `version` を上げたあとに、ネイティブの部分の記録を書き直す |

画面をブラウザで確かめたいときは、`pnpm --filter @sakini/mobile web`（開発用。利用者向けの Web は `apps/web`）。

## 公開する前に決めること

- バンドル ID（iOS の `ios.bundleIdentifier`、Android の `android.package`）。本番のドメインを逆にした形（例：`jp.example.sakini`）にし、一度公開したら変えない。
  ビルドの時に `SAKINI_ANDROID_PACKAGE`・`SAKINI_IOS_BUNDLE_ID` で入れる（`app.config.ts`）。本番の https の `EXPO_PUBLIC_WEB_URL` もあれば、
  招待リンクとメールのリンクをアプリで開く（App Links。`docs/deployment.md` の「アプリで開くリンク」。設計判断 99）
- 配布の方法：試験用のアプリは EAS Build で作っている（上の「試験用のアプリと更新」）。ストアへの載せ方（EAS Submit など）と、
  Apple Developer Program・Google Play の開発者アカウント
- CAPTCHA（設計判断 109）：公開用のビルドは `EXPO_PUBLIC_CAPTCHA_ENABLED=true` で作る。コードを送る・審査用ログインの前に、
  Web の確認の画面（`/captcha`）を WebView で開いて、ロボットによる操作でないことを確かめる。有効にする順番は `docs/deployment.md` の「2. Supabase」
- LINE・Apple・Google・X・Facebook でのログイン（設計判断 210・212・213・214・215）：`EXPO_PUBLIC_AUTH_LINE_ENABLED=true` で作ると
  「LINEでログイン」を、`EXPO_PUBLIC_AUTH_APPLE_ENABLED=true` で作ると「Appleでサインイン」を、
  `EXPO_PUBLIC_AUTH_GOOGLE_ENABLED=true` で作ると「Googleアカウントで続ける」を、`EXPO_PUBLIC_AUTH_X_ENABLED=true` で作ると
  「Xでログイン」を、`EXPO_PUBLIC_AUTH_FACEBOOK_ENABLED=true` で作ると「Facebookでログイン」を、ログインの画面に出す
  （LINE・Apple・Google・X・Facebook の順）。
  端末のブラウザで Supabase の入口と LINE・Apple・Google・X・Facebook の画面を開き、`sakini://auth/callback` に戻ってログインする（`src/lib/oauth-sign-in.ts`）。
  いまは Android だけに出す（iOS は、App Store の審査ガイドライン 4.8 の条件を満たすログインが要り、Apple でサインインを端末の仕組みで作るまで出さない）。
  Supabase と LINE・Apple・Google・X・Facebook の準備は `docs/deployment.md` の「2. Supabase」の「LINE ログイン」「Apple でサインイン」「Google ログイン」「X ログイン」「Facebook ログイン」
- プッシュ通知（設計判断 102）：EAS のプロジェクト ID をビルドの時に `EAS_PROJECT_ID` で入れると、登録の手続きが済んだ人に
  通知の許可を聞き、宛先をサーバーに登録する（ないときは何もしない）。Expo 側の準備とサーバーの設定は `docs/deployment.md` の
  「アプリのプッシュ通知」。通知のアイコンは `assets/notification-icon.png`
- 有料会員の課金（設計判断 62：アプリでは各ストアの課金、Web は Stripe）：Android の Google Play の定期購入は作った（設計判断 106。
  サーバーとワーカーの準備は `docs/deployment.md` の「4.1 Google Play の課金」）。iOS の App Store の課金は保留（オーナーの判断）
- エラー監視（Sentry）の DSN と、ビルドでソースマップを送る設定（`docs/deployment.md` の「5. Sentry」）

## 作り

| 場所                          | 中身                                                                                                                                                                                                                                                                                                                                                                                        |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/app/`                    | 画面（`_layout.tsx` でログインの有無による出し分け、`login`・`verify`・`review-login`・`index`・`discover`・`settings`・`proposals`・`proposals/[id]`・`messages`・`messages/[matchId]`・`onboarding/consent`・`onboarding/area`・`onboarding/age`・`onboarding/profile`・`onboarding/agent`）                                                                                              |
| `src/components/`             | 見た目の部品（`ui.tsx`・`photo.tsx`）、各画面の中身（`home-view.tsx`・`settings-view.tsx`・`proposal-*-view.tsx`・`respond-actions.tsx`・`safety-actions.tsx`・`message-list-view.tsx`・`chat-view.tsx`・`consent-view.tsx`・`area-view.tsx`・`age-view.tsx`・`questionnaire-view.tsx`・`question-input.tsx`・`photo-manager.tsx`・`agent-view.tsx`）、一覧から選ぶ欄（`select-field.tsx`） |
| `src/lib/env.ts`              | 設定（`EXPO_PUBLIC_*`）の読み取りと確かめ                                                                                                                                                                                                                                                                                                                                                   |
| `src/lib/sentry.ts`           | エラー監視（Sentry）。`EXPO_PUBLIC_SENTRY_DSN` があるときだけ送り、送る前に個人情報を消す（`observability.ts`。Web とそろえる。設計判断 93）                                                                                                                                                                                                                                                |
| `src/app/feedback.tsx`        | ご意見を送る（Web の `/feedback` と同じ）。本マッチングのあとの一言は `components/after-match-feedback.tsx`（やり取りの画面の上。設計判断 94）                                                                                                                                                                                                                                              |
| `src/lib/secure-storage.ts`   | ログインの状態の保存（SecureStore に分けて保存）                                                                                                                                                                                                                                                                                                                                            |
| `src/lib/oauth-sign-in.ts`    | LINE・Google・X・Facebook でのログイン（ブラウザで開き、PKCE の鍵で戻りの code をログインの鍵に替える。設計判断 210・212・213・214）                                                                                                                                                                                                                                                        |
| `src/lib/supabase.ts`         | Supabase のクライアント（アプリが前面にある間だけ期限を延ばす）                                                                                                                                                                                                                                                                                                                             |
| `src/lib/api.ts`              | 利用者向けAPI のクライアント（Bearer トークン）                                                                                                                                                                                                                                                                                                                                             |
| `src/lib/home.ts`             | ホームのデータ（Web のホームと同じ数え方）                                                                                                                                                                                                                                                                                                                                                  |
| `src/lib/settings.ts`         | 設定のデータ（Web の設定と同じ条件）                                                                                                                                                                                                                                                                                                                                                        |
| `src/lib/discover.ts`         | さがすの画面の状態（続きを足す・選んだ印。Web の `/discover` と同じ動き）。中身は `components/discover-view.tsx`                                                                                                                                                                                                                                                                            |
| `src/lib/proposals.ts`        | お相手の一覧とプロフィールのデータ（Web の `/proposals` と同じ読み方）                                                                                                                                                                                                                                                                                                                      |
| `src/lib/registration.ts`     | 登録の手続きのデータと年齢確認の申請（Web の `/onboarding/*` と同じ読み方）                                                                                                                                                                                                                                                                                                                 |
| `src/lib/profile.ts`          | 質問票と写真のデータ、写真の追加・削除（Web の `/onboarding/profile` と同じ）                                                                                                                                                                                                                                                                                                               |
| `src/lib/agent.ts`            | あなたのAIのデータ（Web の `/onboarding/agent` と同じ）                                                                                                                                                                                                                                                                                                                                     |
| `src/lib/use-registration.ts` | 登録の手続きの画面で、開ける状態かを確かめて読む（開けなければ次の画面へ）                                                                                                                                                                                                                                                                                                                  |
| `src/lib/images.ts`           | 撮影・写真の選択、送る前の JPEG への書き出し、Storage への送信                                                                                                                                                                                                                                                                                                                              |
| `src/lib/messages.ts`         | メッセージの一覧とやり取りのデータ（Web の `/messages` と同じ読み方）                                                                                                                                                                                                                                                                                                                       |
| `src/lib/use-chat-room.ts`    | やり取りのリアルタイム（購読・取り直し・既読・送信）                                                                                                                                                                                                                                                                                                                                        |
| `src/lib/photos.ts`           | 写真の署名付きURL（見える写真は RLS が決める）                                                                                                                                                                                                                                                                                                                                              |
| `src/lib/format.ts`           | 日時の表示（日本時間。Web と同じ形）                                                                                                                                                                                                                                                                                                                                                        |
| `src/lib/web.ts`              | 規約などを、アプリの中のブラウザ（アプリ用の表示）で開く                                                                                                                                                                                                                                                                                                                                    |
| `src/lib/app-update.ts`       | 動いている更新（EAS Update）と、設定の画面に出す版の表示（設計判断 200）                                                                                                                                                                                                                                                                                                                    |
| `scripts/`                    | ネイティブの部分の見張り（`native-fingerprint.js`）と、EAS の環境の値の確かめ（`check-eas-env.js`）。どちらも設計判断 200                                                                                                                                                                                                                                                                   |
| `assets/`                     | アイコンと起動画面（Web のアイコン `apps/web/public/icons/sakini.svg` から作った PNG）。Google Play の掲載用の `store-icon.png` は `apps/web/scripts/render-icons.mjs` で作る                                                                                                                                                                                                               |

`src/app` の中のフォルダには `index.tsx` を置かず、`proposals.tsx` のようにフォルダと同じ名前のファイルにします。開発用の Web の書き出し（`expo export --platform web --dev`）では、画面ごとのファイル名が名前だけで決まるため、`index.tsx` が2つあると片方が上書きされ、Web 版が動かなくなります。
`_layout.tsx` も同じで、いまは `src/app` と `src/app/(tabs)` に1つずつあるため、開発用の書き出しは動きません。ブラウザで確かめるときは、
開発サーバー（`pnpm --filter @sakini/mobile web`）を使います（プッシュ通知など Web で使えない部品は、Web 版では呼ばないようにしてある）。
