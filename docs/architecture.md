# 設計書との対応と、実装で決めたこと

「サキニ サービス設計書」に対して、このリポジトリで何をどこに実装したか、設計書から追加・変更した点、
まだ決まっていない点をまとめます。

## 全体の構成

設計書の「システム構成」のとおり、画面を担う Next.js、認証とデータを担う Supabase、
エージェント会話を担う Python ワーカーの3つで構成しています。

| 部分            | 場所                                     | 役割                                                             |
| --------------- | ---------------------------------------- | ---------------------------------------------------------------- |
| Next.js         | `apps/web`                               | 画面、利用者向けAPI（`/api/*`）、管理画面                        |
| Supabase        | `supabase/`                              | Auth、Postgres（RLS）、Storage（非公開バケット）、Realtime       |
| Python ワーカー | `apps/worker`                            | 内部API（`/internal/*`）、会話エンジン、ペルソナ生成、日次バッチ |
| 共有パッケージ  | `packages/shared`, `packages/api-client` | Web と将来の Expo アプリで共有するコード                         |

- 利用者のブラウザは RLS 付きで Supabase に直接つなぎ、状態遷移や外部呼び出しを伴う処理だけを API にしています。
- LLM を呼ぶ処理はすべてワーカーに集めています（いまは LLM を呼ばない仮実装）。
- Supabase の secret（service role）キーは、Next.js のサーバー側とワーカーにだけ置いています。

## 画面（設計書「画面一覧」）

| 画面                   | パス                               | 実装                                                                   |
| ---------------------- | ---------------------------------- | ---------------------------------------------------------------------- |
| トップ                 | `/`                                | 済                                                                     |
| 登録・ログイン         | `/login`                           | 済（メールリンクと6桁コード、Google は設定で有効化）                   |
| 同意                   | `/onboarding/consent`              | 済（規約・ポリシー・AI代理会話の3項目を個別に同意）                    |
| 居住地                 | `/onboarding/area`                 | 済                                                                     |
| 待機リスト             | `/waitlist`                        | 済                                                                     |
| 年齢確認               | `/onboarding/age`                  | 済（申請・審査中・却下からの再申請）                                   |
| 質問票                 | `/onboarding/profile`              | 済（4ステップ＋写真、ステップごとに保存）                              |
| エージェント確認       | `/onboarding/agent`                | 済（仮の会話エンジンでサンプル会話）                                   |
| ホーム                 | `/home`                            | 済（提案とマッチの件数。提案の中身は M3）                              |
| 提案詳細               | `/proposals/[id]`                  | M3                                                                     |
| メッセージ一覧・詳細   | `/messages`, `/messages/[matchId]` | 一覧のみ（中身は M3）                                                  |
| 設定                   | `/settings`                        | 済（質問票の編集、一時停止、通知、ログアウト、退会）                   |
| 規約・ポリシー         | `/terms`, `/privacy`               | 下書き（弁護士の確認前）                                               |
| 運営者情報・問い合わせ | `/about`, `/contact`               | 済（運営者情報は空欄）                                                 |
| 管理画面               | `/admin`                           | 年齢確認と写真の審査、提供エリア。通報・会話ログ・バッチ・LLM費用は M3 |

`/onboarding`（次に進むべき画面へ振り分ける入口）と `/unavailable`（利用停止・退会済み）を加えています。

## API（設計書「API一覧」）

| API                                             | 実装                                      |
| ----------------------------------------------- | ----------------------------------------- |
| `POST /api/consent`                             | 済                                        |
| `POST /api/area`                                | 済                                        |
| `POST /api/age-verifications`                   | 済                                        |
| `PUT /api/questionnaire`                        | 済                                        |
| `POST /api/agent/generate`                      | 済（ワーカー経由）                        |
| `POST /api/agent/preview`                       | 済（ワーカー経由）                        |
| `POST /api/proposals/{id}/respond`              | M3                                        |
| `POST /api/reports`, `POST /api/blocks`         | M3（DB と RLS は済）                      |
| `POST /api/contact`                             | 済                                        |
| `POST /api/account/delete`                      | 済                                        |
| `POST /api/admin/age-verifications/{id}/review` | 済                                        |
| `POST /api/admin/photos/{id}/review`            | 済                                        |
| `PUT /api/admin/areas`                          | 済                                        |
| `PATCH /api/settings`                           | 追加（下記）                              |
| `POST /internal/persona/generate`               | 済（テンプレート生成）                    |
| `POST /internal/sessions/preview`               | 済（仮の会話エンジン）                    |
| バッチ `run_daily_matching`                     | 入口のみ（対象者の数を数える）。本体は M3 |

利用者向けAPIは、Web の Cookie と、Expo を想定した `Authorization: Bearer <アクセストークン>` の両方で認証します。
エラーは `{ "error": { "code", "message", "details" } }` の形で返し、`@sakini/api-client` が読みます。

## データモデル（設計書「データモデル」）

15テーブルすべてをマイグレーションで定義し、RLS を有効にしています（`supabase/migrations/`）。
設計書の「利用者からの参照（RLS）」は、行は RLS ポリシー、列は GRANT で実現しています。
たとえば利用者は profiles の表示名などは変えられますが、plan、status、居住地、生年月日、同意・審査の記録は変えられません。

pgTAP のテスト（`supabase/tests/database/`）で、各テーブルの参照範囲を確かめています。

## 設計書から追加・変更した点

| #   | 内容                                                                                                               | 理由                                                                                                           |
| --- | ------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------- |
| 1   | 生年月日を年齢確認の画面で入力し、運営が書類と照合する。承認後は変更できない                                       | 質問票で申告された生年月日と書類を突き合わせられるようにするため。マッチングの年齢条件にも使う                 |
| 2   | profiles に `questionnaire_completed_at`、`email_notifications`、`deleted_at` を追加。status に `deleted` を追加   | 手続きの進み具合、通知設定、退会を表すため                                                                     |
| 3   | 運営者ロールは Auth の `app_metadata.role = "operator"` で表す                                                     | テーブルを増やさないため。app_metadata は service role でしか変更できない                                      |
| 4   | 性別の選択肢は「女性・男性・その他」                                                                               | 設計書に定めがないため。変更は列挙型と質問票の定義で行う                                                       |
| 5   | 退会は、DB の個人データを削除・匿名化し、Auth の利用者はソフト削除する                                             | 相手側に残る会話ログとメッセージの扱いが未決のため、行の参照は残す。メールアドレスは消え、ログインできなくなる |
| 6   | 身分証と写真は、ブラウザ（またはアプリ）から非公開バケットの本人フォルダへ直接アップロードし、API で申請・登録する | サーバーレス関数の本文サイズの上限を避けるため。Expo でも同じ方法で使える                                      |
| 7   | `PATCH /api/settings` を追加                                                                                       | エージェントの一時停止は status の変更で、status はサーバーだけが変えるため                                    |
| 8   | 回数制限は DB で数える（`consume_rate_limit`）。メッセージ送信はトリガーで制限                                     | サーバーが複数台でも共有でき、API を通さないメッセージ送信にも効くため                                         |
| 9   | ログインのメールは token_hash 方式のリンクと6桁コードを併記                                                        | リンクを別のブラウザで開いても使え、Expo アプリではコード入力で使えるため                                      |
| 10  | 質問票の定義は TypeScript（`packages/shared`）が正。ワーカーへは JSON に書き出して渡す                             | Web・Expo・ワーカーで定義をそろえるため。ずれるとテストが失敗する                                              |
| 11  | ワーカーは Supabase の Data API を secret キーで呼ぶ                                                               | 設計書の「service role キーで RLS を越えて書き込む」に合わせるため                                             |
| 12  | 身分証画像の削除は、承認だけでなく却下のときも行う                                                                 | 審査が終わった時点で不要になるため（審査記録は残す）                                                           |

## 会話エンジン

`apps/worker/src/sakini_worker/engine/base.py` に、設計書どおりの境界（`ConversationEngine.run(a, b, cfg) -> SessionResult`）を置いています。
LLM 事業者が未決のため、いまは LLM を呼ばない仮のエンジン `mock` で全体の流れを動かしています。

- 話し方の設定（丁寧語・くだけた口調、絵文字、長さ）を会話に反映する
- 判定は、譲れない条件の衝突を先に見て（あれば即NG）、共通の趣味や価値観の近さで score を出す
- 会話ログは保存前に連絡先（電話・メール・SNS・URL）を検査し、見つかればそのセッションを破棄する

LLM を使うエンジン（設計書の LangGraph による簡易版 v0.1）は、`engine/` に追加して `engine/registry.py` に登録し、
環境変数 `CONVERSATION_ENGINE` で切り替えます。全セッションに engine_name と engine_version を記録するので、
新旧エンジンの結果を比べられます。

## Expo アプリへの展開

- `apps/mobile` に Expo のアプリを追加し、`@sakini/shared` と `@sakini/api-client` を workspace で参照する
- 認証は Supabase Auth のメールの6桁コード（`verifyOtp`）を使い、API は `getAccessToken` で Bearer トークンを渡す
- 読み取りは Supabase に RLS 付きで直接つなぐ（Web と同じ）。画像は Storage の本人フォルダへ直接アップロードする
- 共有パッケージは DOM や Node.js に依存しない TypeScript で書いている（React Native でも動く）

## まだ決まっていないこと（実装に関わるもの）

設計書の「未決事項」に加え、実装で仮に決めたものです。

- LLM 事業者とモデル（会話エンジンとペルソナ生成の本実装）
- メール配信サービス（いまは SMTP に送る作り。ローカルは Mailpit）
- Google ログインのクライアント設定
- 利用規約・プライバシーポリシー・運営者情報の正式な文面
- 回数制限の値（問い合わせ1時間5回、年齢確認の申請1時間5回など。`apps/web/src/lib/rate-limit.ts`）
- 写真の上限枚数（仮に6枚）
- 判定の閾値（仮に 0.6、`service_settings` で変更できる）、日次のトークン上限（仮に1000万）
- 身分証の審査記録の保存期間、退会者の会話ログとメッセージの扱い
