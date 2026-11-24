# 本番環境の手順

サキニを本番で動かすための手順です。構成は設計書の「システム構成」のとおりで、地域はすべて東京にそろえます。

```
利用者のブラウザ ──> Vercel（Next.js：画面と利用者向けAPI）──> Supabase（Auth・DB・Storage・Realtime）
                         │                                          ↑
                         └─ 共有シークレット付き ─> Cloud Run サービス（ワーカーの内部API）─┤──> Claude API
Cloud Scheduler（毎晩）──> Cloud Run ジョブ（日次バッチ。同じイメージ）───────────────┘──> SMTP（通知メール）
```

コマンドは、リポジトリに入っている Supabase CLI 3.3.0 と、Google Cloud CLI 570.0.0 のヘルプで引数を確かめています。
CLI の版が違うときは `--help` で確かめてから実行してください。

## 1. 秘密情報の置き場所

リポジトリには入れません（`.env` と `.env.local` は git の対象外）。

| 値                                                      | 置く場所                                     | 作り方                                                      |
| ------------------------------------------------------- | -------------------------------------------- | ----------------------------------------------------------- |
| Supabase の secret キー                                 | Vercel、Cloud Run（Secret Manager）          | Supabase のダッシュボード（Project Settings → API Keys）    |
| Supabase の publishable キー（公開）                    | Vercel                                       | 同上                                                        |
| `WORKER_SHARED_SECRET`                                  | Vercel と Cloud Run に同じ値                 | `openssl rand -hex 32`                                      |
| `ANTHROPIC_API_KEY`                                     | Cloud Run（Secret Manager）だけ              | Claude Console で発行                                       |
| SMTP の接続先（`MAIL_SMTP_URL`）                        | Vercel、Cloud Run、Supabase Auth の SMTP設定 | メール配信サービスで発行（`smtps://user:pass@host:465` 等） |
| Stripe のシークレットキー・Webhook の署名シークレット   | Vercel                                       | Stripe のダッシュボード（開発はテストモード）               |
| Sentry の DSN（`NEXT_PUBLIC_SENTRY_DSN`・`SENTRY_DSN`） | Vercel、Cloud Run                            | Sentry のプロジェクトの設定（公開されても問題ない値）       |

## 2. Supabase

本番のプロジェクト（東京）は作成済みで、最初の3つのマイグレーション（foundation、tables、rls）を適用済みです。
残り（functions、storage、matching、matching_ui、billing、nationwide_area、referrals、service_phase、face_check、photo_optional、persona_refresh、operator_mfa）を CLI で適用します。

```bash
pnpm exec supabase login
pnpm exec supabase link --project-ref <プロジェクトの ref>
pnpm exec supabase db push --remote --dry-run   # 適用されるマイグレーションを確認する
pnpm exec supabase db push --remote
```

- Supabase CLI 3.x の `db push` は、何も付けないとローカルの DB が対象です。本番には `--remote` を付けます
- 適用後、ダッシュボードの Advisors（Security・Performance）で指摘がないことを確かめます
- `plan_limits` と `service_settings` の初期値はマイグレーションで入ります（K=3、T=12、提案の期限72時間、提供エリアは全国、日次のトークン上限1000万、サービスの段階は事前登録など）

`supabase/config.toml` はローカル開発用です（サイトURLが localhost など）。**そのまま `supabase config push` しないでください**。
認証まわりはダッシュボードで設定します。

| 画面（Authentication）     | 設定                                                                                                                            |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| URL Configuration          | Site URL を `https://<本番のドメイン>`、Redirect URLs に `https://<本番のドメイン>/**`                                          |
| Email Templates            | 「Confirm signup」と「Magic Link」の件名を `【Sakini】ログイン用のリンク`、本文を `supabase/templates/magic_link.html` の内容に |
| メールのワンタイムコード   | 桁数を 6 にする（ログイン画面は6桁のコードを前提にしている）                                                                    |
| SMTP Settings              | 独自の SMTP を設定する（Supabase 標準のメール送信は送信数の上限が小さく、本番向けではない）                                     |
| Rate Limits                | 認証メールの送信上限を、見込みの登録数に合わせる                                                                                |
| Multi-Factor               | 認証アプリ（TOTP）を有効にする（運営者の管理画面で必須）。                                                                      |
| Providers → Google（任意） | Google ログインを使うときだけ有効にし、Vercel の `NEXT_PUBLIC_AUTH_GOOGLE_ENABLED` を `true` にする                             |

メール配信サービスのリンクの書き換え（クリック計測）は止めてください。ログイン用のリンクが使えなくなることがあります。

## 3. Cloud Run（ワーカー）

内部API（サービス）と日次バッチ（ジョブ）を、同じイメージ（`apps/worker/Dockerfile`）から作ります。

```bash
PROJECT_ID=<Google Cloud のプロジェクト>
REGION=asia-northeast1
gcloud config set project "$PROJECT_ID"
gcloud services enable run.googleapis.com cloudbuild.googleapis.com artifactregistry.googleapis.com \
  secretmanager.googleapis.com cloudscheduler.googleapis.com

# イメージ
gcloud artifacts repositories create sakini --repository-format=docker --location="$REGION"
IMAGE="$REGION-docker.pkg.dev/$PROJECT_ID/sakini/worker:$(git rev-parse --short HEAD)"
gcloud builds submit apps/worker --tag="$IMAGE"

# 秘密情報（値は標準入力から渡し、シェルの履歴に残さない）
for name in supabase-secret-key worker-shared-secret anthropic-api-key mail-smtp-url; do
  read -rs -p "$name: " value && echo
  printf '%s' "$value" | gcloud secrets create "$name" --data-file=-
done

# ワーカー用のサービスアカウント（秘密情報を読めるようにする）
gcloud iam service-accounts create sakini-worker
WORKER_SA="sakini-worker@$PROJECT_ID.iam.gserviceaccount.com"
for name in supabase-secret-key worker-shared-secret anthropic-api-key mail-smtp-url; do
  gcloud secrets add-iam-policy-binding "$name" \
    --member="serviceAccount:$WORKER_SA" --role=roles/secretmanager.secretAccessor
done
```

秘密でない設定は、リポジトリの外に YAML で作ります（例：`~/sakini-worker.env.yaml`）。

```yaml
SUPABASE_URL: "https://<プロジェクトの ref>.supabase.co"
CONVERSATION_ENGINE: "simple"
PERSONA_GENERATOR: "claude"
# 判定の指示の版（v1＝今の本番。以前の指示に戻すときは "v0" にしてデプロイし直す）
JUDGE_PROMPT: "v1"
MAIL_TRANSPORT: "smtp"
MAIL_FROM: "Sakini <no-reply@<本番のドメイン>>"
MAIL_OPERATOR_TO: "<運営の宛先>"
SITE_URL: "https://<本番のドメイン>"
BATCH_CONCURRENCY: "4"
```

### 内部API（サービス）

```bash
gcloud run deploy sakini-worker --image="$IMAGE" --region="$REGION" \
  --service-account="$WORKER_SA" \
  --allow-unauthenticated \
  --env-vars-file="$HOME/sakini-worker.env.yaml" \
  --set-secrets=SUPABASE_SECRET_KEY=supabase-secret-key:latest,WORKER_SHARED_SECRET=worker-shared-secret:latest,ANTHROPIC_API_KEY=anthropic-api-key:latest,MAIL_SMTP_URL=mail-smtp-url:latest
```

- Vercel からインターネット経由で呼ぶため、Cloud Run の IAM 認証は外し（`--allow-unauthenticated`）、
  アプリの側で `/internal/*` のすべてに共有シークレット（`X-Internal-Secret`）を求めています。
  シークレットが未設定のときは、すべて拒否します
- 表示された URL を、Vercel の `WORKER_URL` に入れます
- `curl https://<サービスのURL>/healthz` の結果が `"status":"ok"` で、`"engine":"simple"`（Claude を使う会話エンジン）になっていることを確かめます

### 日次バッチ（ジョブ）と毎晩の起動

```bash
gcloud run jobs deploy sakini-daily-matching --image="$IMAGE" --region="$REGION" \
  --service-account="$WORKER_SA" \
  --command=python --args=-m,sakini_worker.batch \
  --tasks=1 --max-retries=1 --task-timeout=3h \
  --env-vars-file="$HOME/sakini-worker.env.yaml" \
  --set-secrets=SUPABASE_SECRET_KEY=supabase-secret-key:latest,ANTHROPIC_API_KEY=anthropic-api-key:latest,MAIL_SMTP_URL=mail-smtp-url:latest

# 起動用のサービスアカウントに、ジョブの実行を許す
gcloud iam service-accounts create sakini-scheduler
SCHEDULER_SA="sakini-scheduler@$PROJECT_ID.iam.gserviceaccount.com"
gcloud run jobs add-iam-policy-binding sakini-daily-matching --region="$REGION" \
  --member="serviceAccount:$SCHEDULER_SA" --role=roles/run.invoker

# 毎晩21時（日本時間）に起動する。時刻は仮（docs/architecture.md の未決事項）
gcloud scheduler jobs create http sakini-daily-matching --location="$REGION" \
  --schedule="0 21 * * *" --time-zone="Asia/Tokyo" \
  --uri="https://run.googleapis.com/v2/projects/$PROJECT_ID/locations/$REGION/jobs/sakini-daily-matching:run" \
  --http-method=POST \
  --oauth-service-account-email="$SCHEDULER_SA"
```

- Cloud Run の API（`*.googleapis.com`）を呼ぶので、トークンは OIDC ではなく OAuth（`--oauth-service-account-email`）です
- `--time-zone` を付けないと UTC で解釈されます
- ジョブは途中で止まっても、完了した組を二重に実行しません。続きは再試行（`--max-retries=1`）か翌日の実行で進みます
- 利用者が増えて3時間で終わらなくなったら、`--task-timeout` か `BATCH_CONCURRENCY` を見直します
- 手動で動かすとき：`gcloud run jobs execute sakini-daily-matching --region="$REGION"`。結果は管理画面の「バッチと費用」とジョブのログ（最後の行に集計の JSON）で確かめます

イメージを更新したら、サービスは `gcloud run deploy`、ジョブは `gcloud run jobs deploy` を同じイメージで実行し直します。

## 4. Vercel（Next.js）

1. GitHub のリポジトリを読み込んでプロジェクトを作り、Root Directory を `apps/web` にする
2. Root Directory の設定にある「Include source files outside of the Root Directory in the Build Step」を有効にする
   （`packages/shared` と `packages/api-client` をビルドで使うため）
3. 関数のリージョンを東京にする（Supabase と同じ地域にして、往復を短くする）
4. 環境変数（Production）を入れる

| 変数                                   | 値                                              |
| -------------------------------------- | ----------------------------------------------- |
| `NEXT_PUBLIC_SUPABASE_URL`             | `https://<プロジェクトの ref>.supabase.co`      |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | Supabase の publishable キー                    |
| `NEXT_PUBLIC_SITE_URL`                 | `https://<本番のドメイン>`                      |
| `NEXT_PUBLIC_AUTH_GOOGLE_ENABLED`      | `false`（Google ログインを有効にしたら `true`） |
| `SUPABASE_SECRET_KEY`                  | Supabase の secret キー                         |
| `WORKER_URL`                           | Cloud Run サービスの URL                        |
| `WORKER_SHARED_SECRET`                 | Cloud Run と同じ値                              |
| `MAIL_TRANSPORT`                       | `smtp`                                          |
| `MAIL_SMTP_URL`                        | SMTP の接続先                                   |
| `MAIL_FROM`                            | `Sakini <no-reply@<本番のドメイン>>`            |
| `MAIL_OPERATOR_TO`                     | 問い合わせ・通報の通知を受ける運営の宛先        |
| `STRIPE_SECRET_KEY`                    | Stripe のシークレットキー（下記「Stripe」）     |
| `STRIPE_WEBHOOK_SECRET`                | Stripe の Webhook の署名シークレット            |
| `STRIPE_PRICE_ID`                      | 有料会員（月額）の Price の ID                  |

5. デプロイ後、ビルドログで pnpm によるインストールと `next build` が通っていることを確かめる
6. 独自ドメインを設定したら、Supabase の Site URL・Redirect URLs、ワーカーの `SITE_URL` も同じドメインにそろえる

## 5. Stripe（有料会員の決済）

女性以外のマッチング後のメッセージは、有料会員（月額）です。決済は Stripe で受けます。
キーが未設定のあいだは、申し込みのボタンを押すと「準備中」と表示されます。

1. Stripe のダッシュボードで商品「Sakini 有料会員」と Price を作り、Price の ID を `STRIPE_PRICE_ID` に入れる。Price は **2,980円・日本円・毎月の定期**、税の扱いは「税込み」か未指定にする（画面の「月額 2,980円（税込）」と違うと、申し込みを止めてログに `the Stripe price … does not match` と出す）
2. シークレットキーを `STRIPE_SECRET_KEY` に入れる（開発とテストではテストモードのキー）
3. Webhook の送り先に `https://<本番のドメイン>/api/billing/webhook` を登録し、次のイベントを選ぶ。署名シークレットを `STRIPE_WEBHOOK_SECRET` に入れる
   - `checkout.session.completed`
   - `customer.subscription.created`、`customer.subscription.updated`、`customer.subscription.deleted`
   - `customer.subscription.paused`、`customer.subscription.resumed`
4. カスタマーポータルの設定で、支払い方法の変更と、期間の終わりでの解約を許可する
5. 手元で試すときは、Stripe CLI で `stripe listen --forward-to localhost:3000/api/billing/webhook` を動かし、表示された署名シークレットを `.env.local` に入れる

有料会員の状態は Webhook を受けたサーバーだけが `subscriptions` に書きます。画面の金額は `@sakini/shared` の `MEMBERSHIP_MONTHLY_YEN`（2,980円）から出します。料金を変えるときは、新しい Price を作って `STRIPE_PRICE_ID` を差し替え、同時にこの定数も変えます（既存の会員の価格は Stripe で別に移行します）。
退会すると定期購読は直ちに解約されます。
友だち紹介の「1か月無料」は、有料会員中の人には Stripe の顧客の残高（次の請求から差し引く値引き）として入り、まだ有料会員でない人には申し込み時の無料期間（30日×特典の数）になります。Stripe 側で追加の設定はいりません。

## 5.5 Sentry（エラー監視）

DSN を入れたときだけ送ります（入れなければ何も送りません）。個人情報は送らない設定にしてあります（`docs/architecture.md` の51）。

1. Sentry で、Web（Next.js）とワーカー（Python）のプロジェクトを作り、それぞれの DSN を控える
2. Vercel：`NEXT_PUBLIC_SENTRY_DSN` と `NEXT_PUBLIC_SENTRY_ENVIRONMENT=production`
3. Cloud Run（内部APIのサービスと日次バッチのジョブの両方）：`SENTRY_DSN` と `SENTRY_ENVIRONMENT=production`。
   ジョブには `BATCH_CRON` も入れる（Cloud Scheduler と同じ時刻。日本時間の crontab。既定は `0 21 * * *`）
4. 日次バッチの監視（Crons の `sakini-daily-matching`）は、最初の実行で自動で作られる。始まらない・4時間で終わらない・失敗したときに通知される
5. 通知の設定で、新しいエラーと Crons の失敗をメールで受け取るようにする
6. 死活監視：`https://<本番のドメイン>/api/health` とワーカーの `/healthz` を、Google Cloud の稼働時間チェック（Uptime checks）などで定期的に呼ぶ

## 6. 運営者を作る

運営者は Auth の `app_metadata.role = "operator"` で表します。本番の値を環境変数で渡して実行します。

```bash
cd apps/web
NEXT_PUBLIC_SUPABASE_URL=https://<プロジェクトの ref>.supabase.co SUPABASE_SECRET_KEY=<secret キー> \
  node scripts/create-operator.mjs <運営者のメールアドレス>
```

シェルの履歴に secret キーを残さないよう、実行後に履歴から消すか、`read -rs` で変数に入れてから渡してください。

運営者が初めて管理画面を開くと、二要素認証の画面（`/operator/mfa`）で認証アプリ（Google Authenticator など）の登録を求められます。
2回目からは、ログインのたびに認証アプリの6桁のコードを入れます。スマートフォンを替えるときは、Supabase のダッシュボードで
その運営者の MFA の登録（factor）を消してから、もう一度登録します。

## 7. 公開前の確認

設計書の「公開前チェックリスト」（届出、規約、審査体制など）とは別に、動作を確かめる手順です。

1. ログイン：メールのリンクと6桁のコードの両方で入れる
2. 年齢確認：書類と、指定のポーズの自撮り（顔認証）を申請 → 管理画面で書類と自撮りを見比べて承認 → 承認メールが届き、書類と自撮りの画像が消えている
   - 運営者は、初めて管理画面を開いたときに認証アプリを登録し、6桁のコードで入れる
   - 写真を承認すると、位置情報（EXIF）が消えている
3. あなたのAIの確認：サンプル会話が Claude で生成される（「仮の会話エンジン」の表示が出ない）
4. 日次バッチ：テスト用の2人を用意し、`gcloud run jobs execute` で動かすと AIマッチングのメールが届く。管理画面の「バッチと費用」に会話とトークン数が出る
5. AIマッチング（お相手の紹介）→ 双方「いいね」→ 本マッチング → 女性が最初のメッセージ → 男性には有料会員の案内が出る
6. 男性がテストモードで有料会員になる → Webhook で有料会員になり、メッセージを読める・返信できる（相手の画面に即時に届く）
   - 5〜6 は正式公開（料金あり）の段階の動きです。公開前に本番で確かめるときは、管理画面の「サービスの段階」で一時的に「正式公開」にし（**「メールで知らせる」のチェックは外す**）、終わったら元の段階に戻してください
   - 事前登録の間は、日次バッチを動かしても会話は作られません（ログに `service phase is prelaunch`）。4 はβ版にしてから確かめます
7. 通報 → 運営のメール → 管理画面で対応
8. 退会：データが消え、ログインできなくなる（有料会員は解約される）

## 8. 運用

- 日次のトークン上限：`service_settings` の `daily_token_limit`（既定1000万）。8割を超えるか、上限で翌日へ回した会話があると、
  `MAIL_OPERATOR_TO` にメールが届く。0 にすると会話を止められる（緊急停止）
- 費用の目安：Claude Haiku 5.5 は入力 $0.10・出力 $0.50（100万トークンあたり。プロンプトが10万トークン以下の場合）。
  設計書の前提（1日3会話、12ターン）では、利用者1人あたり月 $0.09〜0.16 ほど（プロンプトキャッシュの効き方による）。
  実際の額は管理画面の「バッチと費用」と Anthropic の管理画面で確かめる
- 通報：未対応の通報が `report_suspend_threshold`（既定3件）に達した人は、日次バッチの対象から自動で外れる
- サービスの段階：事前登録 → β版（全員無料）→ 正式公開（料金あり）。管理画面の「サービスの段階」で切り替える
  - β版の公開と正式公開のときは、登録している利用者（利用中・お休み中で、メールの通知がオンの人）にお知らせのメールを送れる。
    送信は切り替えの API の中で行う（同時に5通ずつ。`maxDuration` は300秒）。数千人を超えたら、ワーカーのジョブに移すことを考える
  - 正式公開に切り替える日は、利用規約（第6条）のとおり、サイトやメールであらかじめ利用者に知らせる
  - 事前登録の間に受け取った女性の紹介の特典（AIの会話）は、事前登録から切り替えた日から数え直される
