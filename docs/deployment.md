# 本番環境の手順

Sakini を本番で動かすための手順です。画面（Next.js）とワーカー（Python）は AWS の ECS（Fargate）、
データベース・認証・写真の保存は Supabase です。地域はすべて東京（ap-northeast-1）にそろえます（設計判断 60）。

```
利用者のブラウザ ──> WAF ──> ロードバランサー（HTTPS）──> ECS：画面（Next.js：画面と利用者向けAPI）
                                                            │ VPC の中だけ（Service Connect の名前 worker）
                                                            └─> ECS：ワーカーの内部API ─────────┐
EventBridge Scheduler（毎晩）──> ECS：日次バッチ（ワーカーと同じイメージ）─────────────────┤
                                                                                          ├─> Supabase（Auth・DB・Storage・Realtime）
画面・ワーカー・日次バッチは、非公開のサブネットから NAT を通って外へ出る ──────────────────┤─> Claude API
                                                                                          ├─> Amazon SES（通知メール。SMTP）
                                                                                          └─> Stripe・Sentry
```

- ワーカーの内部API はインターネットに出しません。画面のタスクからだけ届きます（セキュリティグループ）。
  そのうえで、`/internal/*` には共有シークレット（`X-Internal-Secret`）も求めます
- 秘密の値は Secrets Manager に置き、ECS がそれぞれのタスクに要るものだけを渡します。Terraform の状態には秘密を残しません
- 構成は Terraform（`infra/terraform`）で作ります。デプロイは GitHub Actions（`.github/workflows/deploy-aws.yml`）から、
  AWS の鍵を置かずに OIDC で行います。main の CI が通るたびに、まだ当てていないマイグレーションを本番の DB に当ててから、
  画面とワーカーを入れ替えます（3.7。設計判断 199）
- 本番のほかに、試す環境（ステージング・開発）は作りません。事前登録の間は、本番で新しい機能の動きを確かめます
  （本番=ステージング=開発。オーナーの判断 2026-12-05。設計判断 151・199）。アプリは、本番につながる試験用の Android の
  アプリを EAS Build で作り、画面のデプロイのたびに同じコミットの更新（EAS Update）を届けます（3.15。設計判断 200）

コマンドは Terraform 1.17.2、AWS プロバイダー 6.74.0、Supabase CLI 3.3.0 で確かめています（Terraform の構成は `terraform validate` まで）。
CLI の版が違うときは `--help` で確かめてから実行してください。

## 段取り（はじめて本番を立てるとき）

`terraform apply` した時から、利用者がいなくても AWS に月 約 $139〜153 かかります（9.）。そこで、費用がほとんどかからない準備（A）を
先に済ませ、apply（B）は事前登録の受付を始める前にします。事前登録をしないなら、β版の公開の2週間ほど前にします。
細かい手順は、表の「手順」の章にあります。Notion の「本番を立てる段取り」のページに、同じ項目のチェックがあります。

デプロイした時から、本番のドメインで開けば事前登録を受け付けます（サービスの段階の初期値は事前登録）。インターネット異性紹介事業の
届出（Notion #17）は事業を始める日の前日までなので、事前登録の受付がそれに当たるかを、A のうちに警察署の窓口で確かめます
（`docs/filings.md` の 1.）。当たるなら、B の前に届出を出します（2026-11-26 に確かめ、当たらなかった。届出はβ版の公開の前日まで）。

**A. いまのうちに（費用はほとんどかからない）**

| 番号 | やること                                                                                                              | 手順                |
| ---- | --------------------------------------------------------------------------------------------------------------------- | ------------------- |
| A1   | Route 53 で買ったドメインの、ホストゾーンの ID（`Z` で始まる）を控える                                                | 3.1                 |
| A2   | 手元に Terraform（1.10 以降）と AWS CLI v2 を入れ、`aws sts get-caller-identity` で本番のアカウントに入れるか確かめる | 3.1                 |
| A3   | Terraform の状態を置く S3 バケットを作る（最初に1回だけ）                                                             | 3.2                 |
| A4   | `terraform.tfvars` と `backend.hcl` を作る（ドメイン・ゾーンの ID・Supabase の URL・運営の宛先。コミットしない）      | 3.3                 |
| A5   | Claude Console で API キーを作って控える（使った分だけかかる）                                                        | 1.                  |
| A6   | Cloudflare の Turnstile でウィジェットを作り、サイトキーとシークレットキーを控える（無料。ホスト名は本番のドメイン）  | 2. の CAPTCHA の 1. |
| A7   | Sentry で Web・ワーカー・アプリのプロジェクトを作り、DSN を控える（無料の Developer プラン）                          | 5. の 1.            |
| A8   | 届出（#17）の時期を警察署の窓口で確かめ、届出書と添付書類をそろえる。電気通信事業の届出（#18）の書類もそろえる        | `docs/filings.md`   |

**B. apply から β版の公開まで（ここから月額がかかる。2週間ほど見る）**

2週間ほど見るのは、SES の本番利用の申請の返事を待つためです。AWS の最初の返事まで最大96時間で、追加の情報を求められると
もっとかかります。返事が来るまで、ログインのメールは確かめた宛先にしか届きません（3.5）。そのため、通るまでは事前登録を告知しません。

| 番号 | やること                                                                                                              | 手順                          |
| ---- | --------------------------------------------------------------------------------------------------------------------- | ----------------------------- |
| B1   | `terraform plan` と `apply`。届いた SNS の確認メールのリンクを開く（証明書の確認は、レコードができてから最大30分）    | 3.3                           |
| B2   | SES の本番利用を申請する（B1 のすぐあと）                                                                             | 3.5 の 1.                     |
| B3   | 秘密の値を入れる（Stripe の2つは、正式公開の前までは仮の値でよい）                                                    | 3.4                           |
| B4   | SES の SMTP の認証情報を作り、`mail-smtp-url` と Supabase の SMTP Settings に入れる。Supabase の Rate Limits も見直す | 3.5 の 2.〜4.、2. の表        |
| B5   | Supabase の Network Restrictions に、NAT の IP（`terraform output nat_public_ips`）を入れる                           | 2. の守りの 2.                |
| B6   | GitHub の変数（Sentry の DSN を含む）を入れ、Deploy to AWS を動かす                                                   | 3.6・3.7、5.                  |
| B7   | 動いているかを確かめ、日次バッチとバックアップを一度ずつ手で動かす                                                    | 3.8、10.1                     |
| B8   | 運営者を作り、管理画面で二要素認証を登録する                                                                          | 6.                            |
| B9   | Turnstile を順に有効にする（サイトキー → デプロイ → アプリを作り直す → Supabase で有効にする）                        | 2. の CAPTCHA の 2.〜5.       |
| B10  | 公開前の確認の8項目（本番の会話エンジンが Claude で動くことを含む。Notion #5・#35）                                   | 7.                            |
| B11  | 手元の診断（`pnpm security:check`）をもう一度流し、本番の AWS と Supabase の設定を画面で確かめる（Notion #45）        | `docs/security-self-check.md` |
| B11a | 事前登録を告知する前に、検索への掲載・Google Search Console・Google アナリティクスを始める                            | 3.9・3.10                     |
| B11b | 広告を出すなら、告知の前に異性紹介事業の届出（#17）を出し、広告の認定・許可を申請する（Google の条件）                | `docs/filings.md`             |
| B12  | 電気通信事業の届出（#18）と、インターネット異性紹介事業の届出（#17。β版の公開の前日まで）を出す                       | `docs/filings.md`             |
| B13  | 届出が済んだら、管理画面の「サービスの段階」で β版にする                                                              | 8.                            |
| B14  | （任意）年齢確認の機械の確認を影の運用で始める（プライバシーポリシーの改定と AWS の設定のあとに。設計判断 174）       | 11.1                          |
| B15  | （任意）顔の数値での二重登録の照らし合わせを始める（マイグレーションと AWS の設定のあとに。設計判断 189）             | 11.3                          |
| B16  | 試験用のアプリ（Android）を EAS Build で作り、マージごとのアプリの更新を始める（設計判断 200）                        | 3.15                          |

**C. 正式公開（料金の開始）の前**

| 番号 | やること                                                                                           | 手順          |
| ---- | -------------------------------------------------------------------------------------------------- | ------------- |
| C1   | Stripe の本番の設定（商品・価格・Webhook・カスタマーポータル）と、秘密の値の入れ直し（Notion #31） | 4.、3.4       |
| C2   | Google Play の課金と、アプリの公開の準備（アプリの計測は 3.13。Notion #34・#84・#101）             | 4.1、7.、3.15 |
| C3   | 年齢確認を機械で自動に承認するかを、影の運用の結果から決める（設計判断 174）                       | 11.2          |
| C4   | ログインの状態の更新の上限（NAT の IP ごと。既定で1時間1800回）が足りるかを見直す（設計判断 183）  | 2. の表       |

**費用の見込み**：A のうちは、ほとんどかかりません（ドメインの年額と、ホストゾーンの月 $0.50 は買ったときから。Supabase の Pro の
月 $25 は 2026-11-26 から）。B の apply からは、AWS が月 約 $139〜153（2週間なら 約 $70〜77）。Claude・SES などは使った分です。

## 1. 秘密情報と設定の置き場所

リポジトリには入れません（`.env`・`.env.local`・`terraform.tfvars`・`backend.hcl`・Terraform の状態は git の対象外）。

| 値                                                                                      | 置く場所                                                                                                            | 作り方                                                   |
| --------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------- |
| Supabase の secret キー（画面・ワーカーと日次バッチ・バックアップで別々。設計判断 152） | Secrets Manager `sakini/production/supabase-secret-key`・`supabase-secret-key-worker`・`supabase-secret-key-backup` | Supabase のダッシュボード（Project Settings → API Keys） |
| `WORKER_SHARED_SECRET`                                                                  | Secrets Manager `sakini/production/worker-shared-secret`                                                            | `openssl rand -hex 32`                                   |
| `ANTHROPIC_API_KEY`                                                                     | Secrets Manager `sakini/production/anthropic-api-key`                                                               | Claude Console で発行                                    |
| Supabase の DB の接続先（`DATABASE_URL`）                                               | Secrets Manager `sakini/production/database-url`                                                                    | ダッシュボードの「Connect」の Session pooler（10.1）     |
| SES の SMTP の接続先（`MAIL_SMTP_URL`）                                                 | Secrets Manager `sakini/production/mail-smtp-url`、Supabase Auth                                                    | 下の「メール（Amazon SES）」                             |
| Stripe のシークレットキー・Webhook の署名シークレット                                   | Secrets Manager `stripe-secret-key`・`stripe-webhook-secret`                                                        | Stripe のダッシュボード（開発はテストモード）            |
| 公開してよい値（Supabase の URL・publishable キー など）                                | GitHub のリポジトリの変数（画面のイメージを作るときに入れる）                                                       | 下の「GitHub の変数」                                    |
| Expo のアクセストークン（`EXPO_TOKEN`。試験用のアプリの更新とビルド）                   | GitHub のリポジトリの秘密（Actions の Secrets）                                                                     | Expo のサイト（3.15）                                    |
| アプリに埋め込む値とアプリのビルドの設定（`EXPO_PUBLIC_*`・パッケージ名など）           | EAS の環境変数（環境 `production`）                                                                                 | 3.15                                                     |
| 秘密でない設定（ドメイン・運営の宛先・Price の ID など）                                | `infra/terraform/app/terraform.tfvars`（手元だけ）                                                                  | `terraform.tfvars.example` を写す                        |

## 2. Supabase

**プラン**：実在の人の登録を受け付ける前に、組織を Pro にします（組織の設定の Billing。設計判断 88）。
Free には自動のバックアップがなく、1週間使われないとプロジェクトが一時停止します。Pro では毎日のバックアップが7日分残ります
（AWS への毎晩の写しと戻し方は「10. バックアップと復旧」）。
2026-11-26 に Pro にし、計算資源（Compute）を Micro にしました。Pro に付く月 $10 の割引（Compute Credits）で Micro がまかなえるので、
支払いは月 $25 です。Free から上げたプロジェクトは Nano のまま残り、Micro と同じ値段がかかるので Micro に替えます（替えるときに数分止まる）。

本番のプロジェクト（東京）は作成済みで、2026-11-26 に、その時点の全42本（foundation から foreign_key_indexes まで）を適用しました。
2026-12-05 に `20261204200000_ai_chat_turn_engine.sql` まで（全78本）を当て、続けて画面とワーカーを `43449b4` でデプロイしました。
同じ日に、残りの3本（`20261205100000_talk_status.sql` から `20261205100200_test_agent_terms_version_4.sql` まで。全81本）を
Claude が Supabase のコネクタで当て（オーナーの判断。記録の `created_by` は `claude-code (Supabase connector)`）、
続けて画面とワーカーを `283acc7` でデプロイしました。

3.7.1 で自動のデプロイを始めたあとは、main に入ったマイグレーションを、デプロイのワークフローが画面とワーカーを入れ替える前に、
AWS の中のタスクで当てます（3.7。設計判断 199）。始める前と、自動のデプロイを止めているときは、オーナーが次の手順
（Supabase CLI）で本番に当ててからデプロイします。
実行する場所は、**オーナーのパソコン**か、**AWS のコンソールの CloudShell**（下の「CloudShell で実行するとき」）です。

パソコンで実行するときに、はじめに用意するもの（1回だけ）：

- Node.js 22 以上と pnpm 10.28.0（`npm install -g pnpm@10.28.0`）
- このリポジトリを手元に置き（`git clone`）、一番上のフォルダ（`package.json` があるところ）で `pnpm install` する。Supabase CLI もこれで入る

プロジェクトの ref は、Supabase の URL（`https://<ref>.supabase.co`）の `<ref>` の部分です。
リポジトリの一番上のフォルダで、main を最新にしてから次を順に実行します。

```bash
git pull
pnpm exec supabase login                                    # ブラウザが開くので、Supabase のアカウントで許可する
pnpm exec supabase link --project-ref <プロジェクトの ref>
pnpm exec supabase migration list --remote      # 本番に当たっているものと、手元の一覧を比べる
pnpm exec supabase db push --remote --dry-run   # 適用されるマイグレーションを確認する（まだ何も変わらない）
pnpm exec supabase db push --remote
pnpm exec supabase migration list --remote      # 当てたあと、手元と本番がそろったことを確かめる
```

- 試す環境（ステージング）は作らず、当てる前後の確かめで手作業の誤りを防ぎます（設計判断 151）。CI は毎回、すべてのマイグレーションを
  空の DB に当てて、RLS のテストと守りの検査を流しています
  - 当てる前：前の晩のバックアップがあることを確かめる（S3 の `db/<日付>/`。「定期のタスクが失敗しました」のメールが来ていない）。
    `--dry-run` に出たマイグレーションが、当てると決めたもの（PR や手順に書いた名前と順番）と同じであることを確かめ、違えば当てずに止める
  - 当てたあと：`migration list --remote` で、手元（Local）と本番（Remote）の列がそろったことを確かめ、下の Advisors を見る
- 自動のデプロイ（3.7）では、Supabase CLI が当てる前に本番の記録と比べ、本番の記録にない版や、記録の最後より前の日時の版が
  あれば、何も当てずに止まります（`--include-all` は付けない）。当てたマイグレーションの名前は、ワークフローのまとめ（Summary）に
  出ます。前の晩のバックアップは確かめないので、「定期のタスクが失敗しました」のメールが来たら、直すまで自動のデプロイを止めます
  （3.7 の `AUTO_DEPLOY`）。Advisors（下）は、当てたあとにときどき見ます
- DB のパスワードは、ふつうは要りません。CLI 3.x は、パスワードを渡さないと、`login` した権限で一時的なログイン用のロールを作って本番の DB につなぎます。それができないと言われたときだけ、ダッシュボードのデータベースの設定（`https://supabase.com/dashboard/project/<プロジェクトの ref>/settings/database`）の「Reset database password」でパスワードを作り直し、`-p` で渡します（リポジトリやチャットには書かない）
- Supabase CLI 3.x の `db push` は、何も付けないとローカルの DB が対象です。本番には `--remote` を付けます
- DB に直接つなげる IP を絞ったあと（下の「DB・API キー・組織の守り」）は、`db push` の前に、作業するパソコン（CloudShell なら CloudShell）の IP を許可に足し、終わったら外します（自動のデプロイのタスクは NAT の IP から出るので、足すものはありません）
- 適用後、ダッシュボードの Advisors（Security・Performance）で、次の想定どおりのもの以外に指摘がないことを確かめます。CI でも、マイグレーションを全部当てた DB で守りの検査を毎回動かしています（設計判断 108）
  - WARN「Public Can Execute SECURITY DEFINER Function」（未ログインで呼べる5つ：`app_requirements`・`current_site_notice`・`get_service_area_prefectures`・`referral_code_is_valid`・`service_phase`）と「Signed-In Users Can Execute SECURITY DEFINER Function」（ログイン後に呼べる45）：画面やアプリから RPC として呼ぶ関数で、マイグレーションで明示的に許可している（ほかの関数は、foundation で既定の実行の権限を外している）。数が増えたら、意図して許可したものか確かめる（ログイン後に呼べる関数の一覧は `supabase/tests/database/security_checks.test.sql`。Advisors の一覧と同じになる）
  - INFO「RLS Enabled No Policy」（23のテーブル）：サーバー（service role）と DB の関数だけが使うテーブルで、ポリシーがないので利用者からは読めない
  - INFO「Unused Index」：利用者がまだいないため。公開から数か月たっても使われない索引は見直す。INFO「No Primary Key」（`private.rate_limit_events`）：回数制限の記録で、外からは見えない
  - 次の2つは Auth の設定についての指摘で、マイグレーションでは増えも減りもしない
    - WARN「Leaked Password Protection Disabled」（漏れたパスワードとの照合が無効）：パスワードを持つのは運営が作る審査用アカウントだけで
      （7. の「Google Play の審査用アカウント」）、利用者はパスワードを使わない（DB のトリガーで、付けることも断る。設計判断 238）
    - INFO「Auth DB Connection Strategy is not Percentage」：Auth が使う DB の接続の上限が、割合ではなく数（10）で決まっている。
      計算資源（いまは Micro）を大きくするときは、この上限も見直す（数のままだと、大きくしても Auth の接続は増えない）
- `plan_limits` と `service_settings` の初期値はマイグレーションで入ります（K=3、T=12、提案の期限72時間、提供エリアは全国、日次のトークン上限1000万、サービスの段階は事前登録、AIとの会話は止めておく（`ai_chat_enabled` が false）など）

**CloudShell で実行するとき**

パソコンに Node.js などを入れずに、AWS のコンソールの CloudShell（上部の「>_」のアイコン）でも実行できます。
リポジトリは非公開なので（設計判断 112）、`git clone` で GitHub のユーザー名とパスワードを聞かれます。パスワードの欄には、
このリポジトリの Contents を読むだけの fine-grained personal access token（期限は短く）を入れ、終わったら GitHub でそのトークンを消します。
パソコンの準備が済んでいれば、パソコンで実行するほうが簡単です。
CloudShell には Node.js（npm）と git が入っていて、インターネットにつながります。保存できるのは地域ごとに 1GB までなので、リポジトリ全体の `pnpm install` はせず、Supabase CLI だけを `npx` で動かします（版はリポジトリの `package.json` の `supabase` に合わせる）。

```bash
git clone --depth 1 https://github.com/shunshun0904/sakini.git
cd sakini
npx --yes supabase@3.3.0 login --no-browser      # 出たリンクを自分のブラウザで開き、表示された確認コードを貼る
npx --yes supabase@3.3.0 link --project-ref <プロジェクトの ref>
npx --yes supabase@3.3.0 migration list --remote
npx --yes supabase@3.3.0 db push --remote --dry-run
npx --yes supabase@3.3.0 db push --remote
npx --yes supabase@3.3.0 migration list --remote
npx --yes supabase@3.3.0 logout                  # 終わったらログアウトし、cd .. && rm -rf sakini で消す
```

`supabase/config.toml` はローカル開発用です（サイトURLが localhost など）。**そのまま `supabase config push` しないでください**。
認証まわりはダッシュボードで設定します。
本番では、下の表のうち SMTP Settings・Rate Limits・Google ログイン・LINE ログイン・X ログイン・Facebook ログイン・Apple でサインインのほかを、2026-11-26 に設定しました（SMTP と Rate Limits は 3.5 の SES の後）。
「Change Email Address」の件名と本文は、その後に設計判断 211 で変えました（メールアドレスの変更と、メールアドレスのない人の登録で共通。
登録では前のメールアドレスがないので、「Email address changed」のお知らせは送られません）。LINE・X など、メールアドレスを
受け取れないログインを有効にする前に、件名を入れ替えて本文を貼り直します（前の本文のままでも登録はできますが、確認のメールと、
ボタンを押したあとの画面が「変更」の文面になります）。
Free プランで 2026-06-03 以降に作ったプロジェクトは、Supabase 標準のメール送信のままだと Email Templates を編集できません
（独自の SMTP か Pro が要る。確認用の環境を Free で作るときに注意）。

| 画面（Authentication）     | 設定                                                                                                                             |
| -------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| URL Configuration          | Site URL を `https://<本番のドメイン>`、Redirect URLs に `https://<本番のドメイン>/**`                                           |
| Email Templates            | 「Confirm signup」と「Magic Link」の件名を `【Sakini】ログイン用のリンク`、本文を `supabase/templates/magic_link.html` の内容に  |
| Email Templates（変更）    | 「Change Email Address」の件名を `【Sakini】メールアドレスの確認`、本文を `supabase/templates/email_change.html` に              |
| Providers → Email          | 「Secure email change」をオフにする（確認は新しいメールアドレスだけ。設計判断 82）                                               |
| Emails の通知              | 「Email address changed」をオン。件名 `【Sakini】メールアドレスが変わりました`、本文 `email_changed_notification.html`           |
| メールのワンタイムコード   | 桁数を 8、有効期限を 3600 秒（1時間）にする（設計判断 108・183。6 から変えるときは下の「確認コードを8桁にする」）                |
| SMTP Settings              | Amazon SES の SMTP を設定する（下の「メール（Amazon SES）」）。Supabase 標準のメール送信は送信数の上限が小さく、本番向けではない |
| Rate Limits                | 認証メールの送信上限（独自の SMTP では、既定で1時間に30人分）を、見込みの登録数に合わせる。コードの確かめの上限は既定のまま      |
| Multi-Factor               | 認証アプリ（TOTP）を有効にする（運営者の管理画面で必須）。                                                                       |
| Providers → Google（任意） | Google ログインを使うときだけ、下の「Google ログイン（設計判断 210）」の順に有効にする                                           |
| Providers → LINE（任意）   | Custom Providers に、LINE ログインを使うときだけ、下の「LINE ログイン（設計判断 212）」の順に作る                                |
| Providers → X（任意）      | X / Twitter (OAuth 2.0) を、X ログインを使うときだけ、下の「X ログイン（設計判断 213）」の順に有効にする                         |
| Providers → Facebook       | Facebook を、Facebook ログインを使うときだけ、下の「Facebook ログイン（設計判断 214）」の順に有効にする                          |
| Providers → Apple（任意）  | Apple を、Apple でサインインを使うときだけ、下の「Apple でサインイン（設計判断 215）」の順に有効にする                           |

メール配信のリンクの書き換え（クリック計測）は使わないでください。ログイン用のリンクが使えなくなることがあります。

**確認コードを8桁にする（設計判断 183）**：本番の桁数を 6 から 8 に変えるときは、この順にします。画面は移る間に届いた
6桁のコードも受け付けるので、途中でログインできなくなることはありません。

1. マイグレーション `20261203170000_billing_email_rate_limit.sql` を当てる（この 2. の初めの `db push` の手順）
2. Web をデプロイする（3.7）。メールのリンクは、開いた画面のボタンを押すとログインする形になる
3. アプリの新しい版を配る（前の版は6桁しか入れられない。テスターに配っている版も入れ替える）
4. Providers → Email の「Email OTP Length」を 8 にする。自分あてにログインのメールを送り、コードが8桁で届くこと、
   リンクとコードの両方で入れることを確かめる（7. の 1.）

本番では、2026-12-05 に 1.・2. を済ませました。アプリはまだ誰にも配っていないので 3. は要りません。4. はまだです。

**CAPTCHA（Cloudflare Turnstile。設計判断 108・109）**

機械による登録と、ログインのコードの大量送信を防ぎます。Supabase で有効にすると、コードを送るときと、パスワードでログインするとき
（審査用アカウント）に確認が要ります。コードを入れるとき・Google でログインするときは要りません。
**順番を守ります**。画面とアプリより先に Supabase で有効にすると、ログインのコードを送れなくなります。

1. Cloudflare のアカウントを作り（無料）、Turnstile でウィジェットを作る。ホスト名は本番のドメイン、モードは Managed。
   出てきた**サイトキー**（公開してよい）と**シークレットキー**（秘密）を控える
2. GitHub の変数 `NEXT_PUBLIC_TURNSTILE_SITE_KEY` にサイトキーを入れてから、まだ出していないコミットでデプロイする（3.7）。
   Web のログイン画面と、アプリが開く確認の画面（`/captcha`）に、確認の部品が入る。出し終えたコミットで動かし直しても入らない。
   入ったかは、`curl -sI https://<本番のドメイン>/login` の `content-security-policy` に
   `frame-src https://challenges.cloudflare.com` があるかで確かめる（ないまま 4. に進むと、Web からログインのコードを送れない）
3. アプリは、ビルドの環境変数 `EXPO_PUBLIC_CAPTCHA_ENABLED=true` で作り直して配る（審査用・内部テストを含む）。
   公開済みの古い版は確認なしで送るため、有効にする前に、強制アップデートの最低の版を上げる。
   アプリをまだ1つも配っていないときは、この手順を待たずに 4. へ進んでよい。そのときは、最初に配る版と、
   本番につなぐ開発用のビルドを、この値で作る（この値なしで作ると、本番でログインのコードを送れない）
4. 最後に、Supabase の Authentication → Attack Protection で CAPTCHA を有効にし、プロバイダーに Turnstile、
   シークレットキーを入れる（シークレットキーは Supabase にだけ入れ、リポジトリや AWS には置かない）
5. Web とアプリで、コードを送れること・審査用ログインができることを確かめる。うまくいかないときは、4. を無効に戻せば元どおりになる

**Google ログイン（設計判断 210）**

ログインの画面に「Googleアカウントで続ける」を出します（Web と、アプリはいまは Android だけ）。どちらも、ブラウザで Supabase の
入口と Google の画面を開き、戻ってきたところで Supabase Auth がログインの鍵を出します（アプリは PKCE で受け取る。
`apps/mobile/src/lib/oauth-sign-in.ts`）。メールのコードで登録した人が同じメールアドレスの Google アカウントで入ると、
Supabase が自動で同じ利用者にまとめます。CAPTCHA の確認は要りません。**順番を守ります**。Google と Supabase の設定（1.〜4.）が
済む前に、画面とアプリでボタンを出さない（5.・6. を最後にする）。ほかのサービスのログインより先に使い始めます（オーナーの判断
2026-12-23）。Google の API の規約に、出会いのサービスを名指しで禁じる決まりは見つかりませんでした（設計判断 262）。

1. Google Cloud のプロジェクトを作り（あれば使う）、Google Auth Platform で次を設定する
   - Branding：アプリ名（Sakini）、ユーザー サポートのメール、ホームページ・プライバシーポリシー・利用規約の URL
     （`https://<本番のドメイン>` の各ページ。External で In production のアプリでは必須）、デベロッパーの連絡先。ロゴは任意。
     承認済みドメイン（Authorized domains）には本番のドメインを、URL や 2. の URI を入れる前に足す（Branding とクライアントで
     使うドメインは、先にここへ登録する決まり）。Supabase の callback のドメインを求められたら、画面の案内に従う
   - Audience：ユーザーの種類は「External」。初めは「Testing」で、テストユーザーに足した Google アカウント（100人まで）だけが
     ログインできる。β版で使い始める前に「Publish app」で「In production」にする
   - Data Access：`openid` を手で足す（`.../auth/userinfo.email` と `.../auth/userinfo.profile` は初めから入っている）。
     ほかの権限は足さない（足すと Google の審査が要ることがある）
2. Google Auth Platform の Clients で OAuth クライアントを作る。種類は「Web application」（Android・iOS の種類は作らない。
   アプリも、ブラウザで Web と同じ入口を使う）
   - Authorized JavaScript origins：`https://<本番のドメイン>`
   - Authorized redirect URIs：`https://<プロジェクトの ref>.supabase.co/auth/v1/callback`（Supabase の Providers → Google の
     画面に出る Callback URL と同じもの）
   - できたクライアント ID とクライアント シークレットを控える。シークレットは Supabase にだけ入れ、リポジトリや AWS には置かない
3. Supabase の Authentication → Providers → Google を有効にし、2. のクライアント ID とシークレットを入れる
4. Authentication → URL Configuration の Redirect URLs に `sakini://auth/callback` を、この形のまま足す（`**` を付けない。
   アプリの戻り先）。Web の戻り先は、上の表の `https://<本番のドメイン>/**` で足りている。Expo Go で本番につないで試すときだけ
   `exp://**` を足し、終わったら外す
5. Web：GitHub の変数 `NEXT_PUBLIC_AUTH_GOOGLE_ENABLED` を `true` にし、まだ出していないコミットでデプロイする（3.7。
   出し終えたコミットで動かし直しても、ボタンは出ない）
6. アプリ：EAS の環境変数 `EXPO_PUBLIC_AUTH_GOOGLE_ENABLED` を `true` にし（3.15 の 4. の表）、アプリの更新（3.15）か
   ビルドで配る。ネイティブの部分は変わらないので、更新で足りる
7. 確かめる：Web と Android で Google アカウントでログインできる。Google の画面で戻る（キャンセルする）と、何も出さずに
   ログインの画面に戻る。メールのコードで登録した人が同じメールアドレスの Google アカウントで入ると、同じアカウント
   （同じ質問票・提案）になる

- Google の画面にアプリ名とロゴを出すには、ブランドの確認（Branding の「Verify Branding」）が要ります（External で
  In production のとき。Testing の間は要らない）。確認がないと、出るのはドメインだけで、独自ドメイン（Supabase の有料プランの
  有料の追加機能）を使わない間は `<プロジェクトの ref>.supabase.co` と出ます。確認は、Google のヘルプではふつう数分で
  終わるとあり、Supabase の資料は数営業日かかることがあるとしています。β版で In production にするときに申し込みます。
  Google の資料は、戻り先（2. の Authorized redirect URIs）のドメインも、持ち主であることを確かめるとしています。
  `supabase.co` は自分のドメインではないので、独自ドメインを使うまで確認が通らないかもしれません（まだ試していない）。
  通らなくても、ログインはできます（出るのがドメインだけになる）
- ボタンの形・色・G のロゴは、Google の決まり（Sign in with Google Branding Guidelines）に合わせています（設計判断 262）。
  G のロゴは標準の色のまま使い、色・形・大きさを変えません。並べるほかのサービスのボタンより目立たなくしません
  独自ドメインを使い始めたら、2. の Authorized redirect URIs に独自ドメインの callback を足します（今の値は残す）
- iOS では出していません。App Store の審査ガイドライン 4.8 で、Google などのログインを主なアカウントに使うアプリは、
  条件（集める情報を名前とメールアドレスに限る・メールアドレスを隠せるなど）を満たすログインも並べる必要があるためです。
  iOS で出す前に、iOS の端末の Sign in with Apple（下の「Apple でサインイン」。いまは Web と Android だけ）などを作ります
- Google Play のデータ セーフティ（アプリの公開の前。段取りの C2）：Google ログインのために新しく申告するものはないと
  考えています。ヘルプは「収集」を、アプリから利用者の端末の外へデータを送ることとしており、ログインの事業者から
  受け取る情報には触れていません（名前とプロフィール画像は、Google から Supabase へ直接渡る）。メールアドレスは、
  メールのコードでのログインのために、もともと申告するもの（目的は「Account management」）です。Play Console で
  申告するときに、この判断も確かめます
- 規約の出典（2026年12月23日に原文を読んだ）：[Google APIs Terms of Service](https://developers.google.com/terms)、
  [API Services User Data Policy](https://developers.google.com/terms/api-services-user-data-policy)、
  [OAuth 2.0 Policies](https://developers.google.com/identity/protocols/oauth2/policies)、
  [ブランドの確認](https://developers.google.com/identity/protocols/oauth2/production-readiness/brand-verification)、
  [ボタンの決まり](https://developers.google.com/identity/branding-guidelines)
- 出典（2026年12月6日に確かめた）：[Supabase の Google ログインの手順](https://supabase.com/docs/guides/auth/social-sign-in/auth-google)、
  [Redirect URLs](https://supabase.com/docs/guides/auth/redirect-urls)、[同じメールアドレスのまとめ](https://supabase.com/docs/guides/auth/identities)、
  [独自ドメイン](https://supabase.com/docs/guides/platform/custom-domains)、
  [Google の Audience のヘルプ](https://support.google.com/cloud/answer/15549945)、
  [Google の Branding のヘルプ](https://support.google.com/cloud/answer/15549049)、
  [App Store Review Guidelines](https://developer.apple.com/app-store/review/guidelines/)、
  [Google Play のデータ セーフティのヘルプ](https://support.google.com/googleplay/android-developer/answer/10787469)

**LINE ログイン（設計判断 212）**

ログインの画面に「LINEでログイン」を出します（Web と、アプリはいまは Android だけ）。Supabase には LINE の組み込みがないので、
Supabase のカスタムの連携（Custom Providers の手入力の OAuth2。識別子は `custom:line`）で LINE ログイン v2.1 につなぎます。
Google と同じく、ブラウザで Supabase の入口と LINE の画面を開き、戻ってきたところで Supabase Auth がログインの鍵を出します
（アプリは PKCE で受け取る。`apps/mobile/src/lib/oauth-sign-in.ts`）。LINE からはメールアドレスを受け取らないので、初めて LINE で
入った人は、同意の前にメールアドレスの登録（設計判断 211）へ進みます。CAPTCHA の確認は要りません。**順番を守ります**。
LINE と Supabase の設定とチャネルの公開（1.〜7.）が済む前に、画面とアプリでボタンを出さない（8.・10. を最後にする）。

1. 上の「Change Email Address」の件名と本文を入れ替える（済んでいれば要らない。メールアドレスの登録の確認のメールになる）
2. LINE Developers コンソールで、プロバイダー（会社。なければ作る）の下に LINE ログインのチャネルを作る。アプリタイプは
   「ウェブアプリ」（アプリも、ブラウザで Web と同じ入口を使う）。チャネル名（Sakini）などは画面の案内に従って入れる
3. チャネルの「LINEログイン設定」タブで、コールバック URL に `https://<プロジェクトの ref>.supabase.co/auth/v1/callback` を入れる
   （5. の Supabase の画面に出る Callback URL と同じもの）
4. 「チャネル基本設定」タブのチャネル ID とチャネルシークレットを控える。シークレットは Supabase にだけ入れ、リポジトリや AWS には
   置かない。同じタブの OpenID Connect のメールアドレスの取得権限は申請しない（メールアドレスは受け取らない）
5. Supabase の Authentication → Providers の「Custom Providers」で「New Provider」を押し（「Enable Custom Providers」が出ていれば、
   先にそれを押す）、次の値で作る。画面の Callback URL が 3. で入れたものと同じことを確かめ、「Create and enable provider」で作る

   | 欄                        | 値                                                                                             |
   | ------------------------- | ---------------------------------------------------------------------------------------------- |
   | Provider Identifier       | `line`（前に `custom:` が付き `custom:line` になる。画面とアプリはこの名前で呼ぶので変えない） |
   | Display Name              | `LINE`                                                                                         |
   | Configuration Method      | Manual configuration                                                                           |
   | Issuer URL                | `https://access.line.me`（この画面では必須。手入力の OAuth2 では使わない）                     |
   | Authorization URL         | `https://access.line.me/oauth2/v2.1/authorize`                                                 |
   | Token URL                 | `https://api.line.me/oauth2/v2.1/token`                                                        |
   | Userinfo URL              | `https://api.line.me/oauth2/v2.1/userinfo`                                                     |
   | JWKS URI                  | `https://api.line.me/oauth2/v2.1/certs`（手入力の OAuth2 では使わない）                        |
   | Client ID・Client Secret  | 4. のチャネル ID とチャネルシークレット                                                        |
   | Scopes                    | `openid, profile`（`email` は入れない）                                                        |
   | Allow users without email | オン（LINE からメールアドレスを受け取らないため。オフのままだとログインできない）              |

6. Authentication → URL Configuration の Redirect URLs に `sakini://auth/callback` があることを確かめる（Google ログインの 4.。
   なければ、この形のまま足す。`**` を付けない）
7. LINE Developers コンソールで、チャネルを「開発中」から「公開済み」にする。「開発中」の間は、チャネルの Admin か Tester の
   権限を持つ人しか LINE ログインを使えない
8. Web：GitHub の変数 `NEXT_PUBLIC_AUTH_LINE_ENABLED` を `true` にし、まだ出していないコミットでデプロイする（3.7。
   出し終えたコミットで動かし直しても、ボタンは出ない）
9. 確かめる（Web）：LINE でログインすると、メールアドレスの登録の画面に進み、確認のメールのボタンを押すと登録が済んで先へ進む。
   LINE の画面でキャンセルすると、何も出さずにログインの画面に戻る。ログアウトしてもう一度 LINE で入ると、同じアカウントになる。
   「LINEでのログインに失敗しました」と出て入れないときは、Supabase のダッシュボードの Auth のログで、どこで断られたかを見る。
   すぐに直せないときは、変数を `false` に戻して、まだ出していないコミットでデプロイする
10. アプリ：EAS の環境変数 `EXPO_PUBLIC_AUTH_LINE_ENABLED` を `true` にし（3.15 の 4. の表）、アプリの更新（3.15）か
    ビルドで配る。ネイティブの部分は変わらないので、更新で足りる。Android で 9. と同じことを確かめる

- メールのコードで登録した人が LINE で入っても、同じ利用者にはまとまりません（LINE からメールアドレスを受け取らないため）。
  メールアドレスの登録で、ほかの人が使っているメールアドレスを入れると、設計判断 211 の④の案内になります
- 偽の LINE の E2E（`apps/web/e2e/line-login.spec.ts`）では確かめられない2つ（Supabase がトークンの窓口へ送る形と、
  LINE の画面に付ける state の形）は、9. で初めて確かめます（`docs/architecture.md` の「まだ決まっていないこと」）
- Supabase の Free プランで作れるカスタムの連携は3つまでです（LINE で1つ使う）
- **LINEヤフーに「使ってよい」と確かめるまで、8.・10. に進みません**（設計判断 261。オーナーの判断 2026-12-23「問い合わせて決める」）。
  LINE の [Usage Guidelines for the LINE Login Button](https://terms2.line.me/LINE_Developers_Guidelines_for_Login_Button) の 4.15.2 は、
  知り合いでない異性との出会い・交際を目的とする媒体にログインボタンを置くことを禁じています。置くだけで同意したとみなされ、
  違反すると利用を止められたり、損害の補償を求められたりすることがあります（6.1・6.2）
  - **ロゴを外しても、この制限はなくなりません**（2026年12月23日に原文で確かめた）。ガイドラインの「LINE Login Button」は、
    LINE にログインするための機能（ボタン・リンクなど）のことで（1.2）、置くなら公式の画像を使うことも決まりです（4.2）
  - [LINEヤフー共通利用規約](https://www.lycorp.co.jp/ja/company/terms/) の 15.（11）も、面識のない第三者との出会いや交際を目的とする
    行為を禁じています（LINEヤフーの認めたものを除く）。LINE ログインの API に当てはまるかは、規約からは分かりません。
    [LINE開発者契約](https://terms2.line.me/LINE_Developers_Agreement?lang=ja) には、出会い・交際を名指しした禁止はありません
  - 問い合わせ先は、ガイドラインの 10. にある [LINEヤフーのお問い合わせ](https://www.lycorp.co.jp/ja/contact/) か、LINE Developers の
    よくある質問にある [問題報告フォーム](https://contact-cc.line.me/serviceId/11556)（返事が来ないこともあると書いてある）。聞くことは、
    「18歳以上だけが使い、年齢確認をするマッチングサービスで、LINE ログインとログインボタンを使えるか。4.15.2 と共通利用規約の
    15.（11）に当たるか。使えるなら、必要な手続きは何か」。返事は残しておきます
  - 断られたら、LINE ログインを外します。返事がないときは、有効にしないまま、どうするかをオーナーに確かめます
  - 参考：ペアーズ・Omiai・with・タップルは、公式のヘルプで LINE でのログインを案内しています（2026年12月23日に確かめた）。
    LINEヤフーから個別に許可を得ているのかは分からないので、使ってよい根拠にはしません
- **使ってよいと確かめられたら、8. の前に、退会のときの連携の解除を作ります**（まだない）。LINE の
  [開発ガイドライン](https://developers.line.biz/ja/docs/line-login/development-guidelines/)は、退会や連携の解除のときに、利用者が
  アプリに与えた権限を [取り消すエンドポイント](https://developers.line.biz/ja/reference/line-login/)で取り消すことと、そのとき何が
  起きるかを規約などに書くことを、必須にしています。取り消しには利用者の LINE のアクセストークンが要ります。
  [LINEユーザーデータポリシー](https://terms2.line.me/LINE_Developers_user_data_policy?lang=ja)の 3.2.10 は、LINE との連携を解除する
  機能も求めています
- ボタンの LINE のアイコンは、LINE が配る公式の画像をそのまま使い、形・色・縦横の比を変えません（LINE の
  [ログインボタンのデザインガイドライン](https://developers.line.biz/ja/docs/line-login/login-button/)）。置いてあります
- iOS では出していません（Google ログインと同じく、App Store の審査ガイドライン 4.8 のため。iOS の端末の Sign in with Apple
  を作ってから出す。下の「Apple でサインイン」）
- Google Play のデータ セーフティ：Google ログインと同じく、新しく申告するものはないと考えています（LINE のユーザーの識別子・
  表示名・プロフィール画像は、LINE から Supabase へ直接渡る）。Play Console で申告するときに、この判断も確かめます
- 出典（2026年12月6日に調べた。LINE の資料は、この作業の環境から直接は開けず、検索の結果で中身を確かめたので、操作するときに
  画面と照らし合わせる）：[Supabase の Custom OAuth/OIDC Providers](https://supabase.com/docs/guides/auth/custom-oauth-providers)、
  [LINE ログインを始めよう](https://developers.line.biz/ja/docs/line-login/getting-started/)、
  [ウェブアプリに LINE ログインを組み込む](https://developers.line.biz/ja/docs/line-login/integrate-line-login/)、
  [LINE ログイン v2.1 API リファレンス](https://developers.line.biz/ja/reference/line-login/)、
  [ユーザーのプロフィール情報を取得する](https://developers.line.biz/ja/docs/basics/user-profile/)、
  [権限を管理する](https://developers.line.biz/ja/docs/line-developers-console/managing-roles/)、
  [LINE ログインボタン デザインガイドライン](https://developers.line.biz/ja/docs/line-login/login-button/)、
  [LINE ログインのセキュリティチェックリスト](https://developers.line.biz/ja/docs/line-login/security-checklist/)

**X ログイン（設計判断 213）**

ログインの画面に「Xでログイン」を出します（Web と、アプリはいまは Android だけ。LINE・Google の後ろに、X のロゴを
付けた控えめなボタン）。Supabase に組み込みの「X / Twitter (OAuth 2.0)」（識別子は `x`）を使います。古い「Twitter (OAuth 1.0a)」は使いません
（Supabase の資料も OAuth 2.0 の方を勧めている）。Google・LINE と同じく、ブラウザで Supabase の入口と X の画面を開き、戻ってきた
ところで Supabase Auth がログインの鍵を出します（X との間の PKCE も Supabase が行う）。X で確かめたメールアドレスがある人は、
そのメールアドレスで登録され、ない人は、同意の前にメールアドレスの登録（設計判断 211）へ進みます。CAPTCHA の確認は要りません。
**順番を守ります**。X と Supabase の設定とクレジットの用意（1.〜7.）が済む前に、画面とアプリでボタンを出さない（8.・10. を最後にする）。

**いまの作りのままでは有効にしません**。X の開発者ポリシー（Developer Policy の X Login）は、次の2つを求めています
（2026年12月23日に原文を読んだ。設計判断 262）。有効にする前に作ります。

- X でログインした人の X の情報（いまのユーザー名・アイコン・X のロゴ）を、サービスの画面にはっきり出す（いまはどこにも出していない）
- X のボタンを、ほかの登録・ログインの方法と同じか、それより目立つ形で出す（いまは LINE のボタンのほうが目立つ）

開発者アカウントの登録では、X の API を何に使うかを書いて申し込みます。書いた使いみちから外れると規約の違反になるので、出会いの
サービスのログインに使うことを、そのまま書きます。

1. 上の「Change Email Address」の件名と本文を入れ替える（済んでいれば要らない。メールアドレスの登録の確認のメールになる）
2. X の Developer Console（`https://console.x.com`。Supabase の資料は、developer.x.com の X Developer Dashboard で説明している）で
   アプリを作る（アプリ名は Sakini など）。OAuth 1.0a 用の API Key と API Secret が出ても使わない
3. アプリの「User authentication settings」の「Set up」で、次のように設定して保存する。画面の名前は変わることがあるので、
   操作するときに照らし合わせる
   - App permissions：`Read`（Supabase が求めるのは読み取りの権限だけ。書き込みは求めない）
   - Request email from users：オン（X で確かめたメールアドレスを受け取るため。Supabase の資料の手順）
   - Type of App：`Web App, Automated App or Bot`（confidential client。Client Secret が出る）
   - App info の Callback URL：`https://<プロジェクトの ref>.supabase.co/auth/v1/callback`（5. の Supabase の画面に出る
     Callback URL と同じもの。末尾の `/` の有無まで同じにする）
   - Website URL：`https://<本番のドメイン>`、Terms of service：`https://<本番のドメイン>/terms`、
     Privacy policy：`https://<本番のドメイン>/privacy`
4. 「Keys and tokens」で OAuth 2.0 の Client ID を控え、Client Secret を作って（Regenerate）控える。シークレットは Supabase にだけ
   入れ、リポジトリや AWS には置かない（あとで作り直したときは、5. の Supabase の値も入れ替える）
5. Supabase の Authentication → Sign In / Providers の「X / Twitter (OAuth 2.0)」を開き、「X / Twitter enabled」をオンにして、
   4. の Client ID と Client Secret を入れ、「Allow users without an email」をオンにして保存する（X で確かめたメールアドレスのない
   人も入れて、ログインのあとで登録してもらう。オフだと、その人はログインできない）。「Twitter (OAuth 1.0a)」は有効にしない。
   画面の Callback URL が 3. で入れたものと同じことを確かめる
6. X の API のクレジットを用意する。X の API は前払いのクレジットの従量課金で、Developer Console でクレジットを買い、使った分が
   差し引かれる。残高がなくなるか、請求の期間ごとの使う額の上限に届くと、API へのリクエストが止まる。ログインのたびに Supabase が
   読むユーザー情報（`GET /2/users/me`）が課金されるかは資料からははっきりしない（課金されるなら、止まるとログインもできなくなる）。
   自動の補充（残高が決めた額を下回ったら、決めた額を買う。支払い方法の登録が要る）と、使う額の上限を設定する
7. Authentication → URL Configuration の Redirect URLs に `sakini://auth/callback` があることを確かめる（Google ログインの 4.。
   なければ、この形のまま足す。`**` を付けない）
8. Web：GitHub の変数 `NEXT_PUBLIC_AUTH_X_ENABLED` を `true` にし、まだ出していないコミットでデプロイする（3.7。
   出し終えたコミットで動かし直しても、ボタンは出ない）
9. 確かめる（Web）：X でログインすると、X で確かめたメールアドレスがあれば同意の画面へ、なければメールアドレスの登録の画面へ進む
   （メールアドレスを確かめた X のアカウントで同意の画面へ進めば、メールアドレスを受け取れている）。X の画面でキャンセルすると、
   何も出さずにログインの画面に戻る。ログアウトしてもう一度 X で入ると、同じアカウントになる。「Xでのログインに失敗しました」と
   出て入れないときは、Supabase のダッシュボードの Auth のログで、どこで断られたかを見る（X のクレジットの残高も見る）。すぐに
   直せないときは、変数を `false` に戻して、まだ出していないコミットでデプロイする。数回ログインしたあとで、Developer Console の
   使用量で、ログインで使った額を見る
10. アプリ：EAS の環境変数 `EXPO_PUBLIC_AUTH_X_ENABLED` を `true` にし（3.15 の 4. の表）、アプリの更新（3.15）か
    ビルドで配る。ネイティブの部分は変わらないので、更新で足りる。Android で 9. と同じことを、X のアプリを入れた端末と
    入れていない端末の両方で確かめる

- メールのコードで登録した人が、同じメールアドレスを X で確かめているアカウントで入ると、Supabase が自動で同じ利用者に
  まとめます（Google と同じ。E2E で確かめた）。X でメールアドレスを確かめていない人は、まとまりません（メールアドレスの登録で、
  ほかの人が使っているメールアドレスを入れると、設計判断 211 の④の案内になる）
- Supabase が X から受け取って保存するものは、X のユーザーの識別子、名前とユーザー名、プロフィール画像とウェブサイトの
  アドレス、アカウントを作った日時、X で確かめたメールアドレスです（手元の偽の X で確かめた。プライバシーポリシーの 1.）。
  使うのはメールアドレスと識別子だけです
- 偽の X の E2E（`apps/web/e2e/x-login.spec.ts`）では確かめられないこと（本物の X の画面・キャンセルの戻り方・メールアドレスの
  受け取り・料金）は、9.・10. で初めて確かめます（`docs/architecture.md` の「まだ決まっていないこと」）
- ボタンの X のロゴは、X の公式の
  [Brand Quick Guide](https://about.x.com/content/dam/about-twitter/x/brand-toolkit/x-brand-guidelines.pdf) のものです（設計判断 261）。
  使える色は黒か白だけで、形を変えません
- iOS では出していません（Google・LINE と同じく、App Store の審査ガイドライン 4.8 のため。iOS の端末の Sign in with Apple を
  作ってから出す。下の「Apple でサインイン」）
- Google Play のデータ セーフティ：Google・LINE と同じく、新しく申告するものはないと考えています（X から受け取る情報は、
  X から Supabase へ直接渡る）。Play Console で申告するときに、この判断も確かめます
- 出典（2026年12月6日に調べた。Supabase と X の資料は、この作業の環境から直接は開けず、Supabase の資料はリポジトリの原稿と
  ダッシュボードのソース、X の資料は検索の結果で中身を確かめたので、操作するときに画面と照らし合わせる）：
  [Supabase の Sign in with X / Twitter](https://supabase.com/docs/guides/auth/social-sign-in/auth-twitter)、
  [X の開発者アプリ（Developer Console）](https://docs.x.com/fundamentals/developer-apps)、
  [X の OAuth 2.0（Authorization Code Flow with PKCE）](https://docs.x.com/fundamentals/authentication/oauth-2-0/authorization-code)、
  [X の GET /2/users/me](https://docs.x.com/x-api/users/get-users-me)、
  [X API の料金とクレジット](https://docs.x.com/x-api/getting-started/pricing)、
  [X API の請求の仕組み](https://docs.x.com/x-api/fundamentals/post-cap)

**Facebook ログイン（設計判断 214）**

会社の登記のあと（2027年3月前半の予定）に使い始めます（オーナーの判断 2026-12-23。登記の書類の要るビジネス認証を求められることが
あるため。8.）。Meta のプラットフォームの規約と開発者のポリシーに、出会いのサービスのログインを名指しで禁じる決まりは
見つかりませんでした（設計判断 262）。Facebook に出会いのサービスの**広告**を出すときは別で、Meta の
書面の許可が要るとされています（検索の結果で確かめた。広告を出す前に、Meta の広告の決まりの「Dating」の原文を読む）。

ログインの画面に「Facebookでログイン」を出します（Web と、アプリはいまは Android だけ。LINE・Google・X の後ろに、Facebook の
ロゴを付けた、X と同じ控えめなボタン）。Instagram のログインの代わりです（Instagram の、一般の利用者のアカウントで使える API は、2024年12月4日で終わっている）。Supabase に組み込みの「Facebook」（識別子は `facebook`）を使います。Google・LINE・X と同じく、
ブラウザで Supabase の入口と Facebook の画面を開き、戻ってきたところで Supabase Auth がログインの鍵を出します。Facebook から
メールアドレスを受け取れた人は、そのメールアドレスで登録され、受け取れない人（電話番号だけで Facebook に登録した人や、
メールアドレスを渡すのを断った人など）は、同意の前にメールアドレスの登録（設計判断 211）へ進みます。CAPTCHA の確認は要りません。
**順番を守ります**。Meta のアプリと Supabase の設定（1.〜8.）が済む前に、画面とアプリでボタンを出さない（9.・11. を最後にする）。

1. 上の「Change Email Address」の件名と本文を入れ替える（済んでいれば要らない。メールアドレスの登録の確認のメールになる）
2. Meta for Developers（`https://developers.facebook.com`）の My Apps → Create App で、アプリを作る（アプリ名は Sakini など）。
   アプリの種類や用途（ユースケース）を聞かれたら、Facebook ログインで利用者を確かめて登録する用途（Supabase の資料では
   「Authentication and Account Creation」）を選ぶ。画面の名前は変わることがあるので、操作するときに照らし合わせる
3. Facebook Login の Settings の「Valid OAuth Redirect URIs」に `https://<プロジェクトの ref>.supabase.co/auth/v1/callback` を
   入れて保存する（6. の Supabase の画面に出る Callback URL と同じもの）
4. Use Cases の「Authentication and Account Creation」の Edit で、`public_profile` と `email` が「Ready for testing」になっている
   ことを確かめる（`email` がなければ Add で足す。Supabase の資料で必須とされている手順で、`email` がないとメールアドレスを
   受け取れない）。この2つの権限は、Meta の App Review が要らない
5. Settings → Basic で、App ID を控え、App Secret を「Show」で出して控える。シークレットは Supabase にだけ入れ、リポジトリや
   AWS には置かない（あとで作り直したときは、6. の Supabase の値も入れ替える）。同じ画面で、本番のモード（Live）にするのに
   要る欄を埋めて保存する
   - Privacy Policy URL：`https://<本番のドメイン>/privacy`、Terms of Service URL：`https://<本番のドメイン>/terms`
   - User data deletion：データの削除の方法の URL（Data Deletion Instructions URL）に `https://<本番のドメイン>/account-deletion`
     （退会の方法と消すデータのページ。Meta から削除の依頼を受け取る callback は作っていない）
   - App Icon（Sakini のアイコン）・Category・App Purpose など、画面が求める欄
6. Supabase の Authentication → Sign In / Providers の「Facebook」を開き、「Facebook enabled」をオンにして、5. の App ID を
   「Facebook client ID」に、App Secret を「Facebook secret」に入れ、「Allow users without an email」をオンにして保存する
   （メールアドレスを受け取れない人も入れて、ログインのあとで登録してもらう。オフだと、その人はログインできない）。
   画面の Callback URL が 3. で入れたものと同じことを確かめる
7. Authentication → URL Configuration の Redirect URLs に `sakini://auth/callback` があることを確かめる（Google ログインの 4.。
   なければ、この形のまま足す。`**` を付けない）
8. Meta のアプリを本番のモード（Live）にする。開発のモード（Development）の間は、アプリの役割（管理者・開発者・テスターなど）を
   持つ人しか Facebook ログインを使えない。Live にするときに、データの使い方の確認（Data Use Checkup）やビジネス認証
   （Business Verification）を求められたら、先に済ませる。ビジネス認証は、会社の情報とそれを示す書類で確かめるので、会社の
   登記が済んでからになる（`docs/architecture.md` の「まだ決まっていないこと」）
9. Web：GitHub の変数 `NEXT_PUBLIC_AUTH_FACEBOOK_ENABLED` を `true` にし、まだ出していないコミットでデプロイする（3.7。
   出し終えたコミットで動かし直しても、ボタンは出ない）
10. 確かめる（Web）：Facebook でログインすると、Facebook からメールアドレスを受け取れれば同意の画面へ、受け取れなければ
    メールアドレスの登録の画面へ進む。Facebook の画面でキャンセルすると、何も出さずにログインの画面に戻る。ログアウトして
    もう一度 Facebook で入ると、同じアカウントになる。「Facebookでのログインに失敗しました」と出て入れないときは、Supabase の
    ダッシュボードの Auth のログで、どこで断られたかを見る。すぐに直せないときは、変数を `false` に戻して、まだ出していない
    コミットでデプロイする
11. アプリ：EAS の環境変数 `EXPO_PUBLIC_AUTH_FACEBOOK_ENABLED` を `true` にし（3.15 の 4. の表）、アプリの更新（3.15）か
    ビルドで配る。ネイティブの部分は変わらないので、更新で足りる。Android で 10. と同じことを、Facebook のアプリを入れた端末と
    入れていない端末の両方で確かめる

- メールのコードで登録した人が、同じメールアドレスの Facebook で入ると、Supabase が自動で同じ利用者にまとめます（Google・X と
  同じ。Supabase は Facebook から受け取ったメールアドレスを確かめ済みとして扱う。E2E で確かめた）。Facebook が確かめていない
  メールアドレスを渡さないかは、Meta の資料では確かめられていません（`docs/architecture.md` の「まだ決まっていないこと」）
- Supabase が Facebook から受け取って保存するものは、Facebook のユーザーの識別子、名前（姓・名と表示名）、プロフィール画像の
  アドレス、受け取れたときはメールアドレスです（Supabase Auth のソースと手元の偽の Facebook で確かめた。プライバシーポリシーの
  1.）。使うのはメールアドレスと識別子だけです
- 偽の Facebook の E2E（`apps/web/e2e/facebook-login.spec.ts`）では確かめられないこと（本物の Facebook の画面・キャンセルの
  戻り方・メールアドレスの受け取り・本番のモード）は、8.・10.・11. で初めて確かめます（`docs/architecture.md` の
  「まだ決まっていないこと」）
- ボタンの Facebook のロゴは、Meta の[ブランドのページ](https://www.meta.com/brand/resources/facebook/logo/)で配っている公式の
  ものです（設計判断 261）。青い丸に白い f の全体を使い、形・色を変えず、16px より小さくしません
- Meta は、本番のモードのアプリに、年に1回のデータの使い方の確認（Data Use Checkup）を求めます。知らせが来たら、Facebook
  ログインで受け取る情報は登録とログインにだけ使う、と答えます
- iOS では出していません（Google・LINE・X と同じく、App Store の審査ガイドライン 4.8 のため。iOS の端末の Sign in with Apple を
  作ってから出す。下の「Apple でサインイン」）
- Google Play のデータ セーフティ：Google・LINE・X と同じく、新しく申告するものはないと考えています（Facebook から受け取る情報は、
  Facebook から Supabase へ直接渡る）。Play Console で申告するときに、この判断も確かめます
- 出典（2026年12月6日に調べた。Supabase と Meta の資料は、この作業の環境から直接は開けず、Supabase の資料はリポジトリの原稿と
  ダッシュボードのソース、Meta の資料は検索の結果で中身を確かめたので、操作するときに画面と照らし合わせる）：
  [Supabase の Sign in with Facebook](https://supabase.com/docs/guides/auth/social-sign-in/auth-facebook)、
  [Meta のアクセスレベル](https://developers.facebook.com/docs/graph-api/overview/access-levels/)、
  [Meta のビジネス認証](https://developers.facebook.com/docs/development/release/business-verification)、
  [Meta のアプリの基本設定](https://developers.facebook.com/docs/development/create-an-app/app-dashboard/basic-settings)、
  [Meta のデータの削除の方法](https://developers.facebook.com/docs/development/create-an-app/app-dashboard/data-deletion-callback)、
  [Meta の Data Use Checkup](https://developers.facebook.com/docs/resp-plat-initiatives/individual-processes/data-use-checkup)、
  [Facebook ログインの権限の審査](https://developers.facebook.com/documentation/facebook-login/guides/permissions/review)、
  [Facebook ログインの手動の流れ（キャンセルの戻り方）](https://developers.facebook.com/docs/facebook-login/guides/advanced/manual-flow)、
  [Facebook ログインのボタンの決まり](https://developers.facebook.com/docs/facebook-login/userexperience)、
  [Instagram Basic Display API の終了](https://developers.facebook.com/blog/post/2024/09/04/update-on-instagram-basic-display-api)

**Apple でサインイン（設計判断 215）**

ログインの画面に「Appleでサインイン」を出します（Web と、アプリはいまは Android だけ。LINE の次、Google の前）。Supabase に
組み込みの「Apple」（識別子は `apple`）を使います。Google・LINE・X・Facebook と同じく、ブラウザで Supabase の入口と Apple の
画面を開き、戻ってきたところで Supabase Auth がログインの鍵を出します（Apple から Supabase へは form_post で戻り、Supabase から
Sakini へは、ほかのログインと同じ形で戻る）。Apple から受け取るメールアドレス（Apple に登録しているものか、利用者がメールを
非公開にしたときに Apple が作る転送用のもの）で登録され、同意の画面から始まります。受け取れないときは、同意の前にメールアドレスの
登録（設計判断 211）へ進みます。CAPTCHA の確認は要りません。
**順番を守ります**。Apple と Supabase の設定（1.〜9.）と、ボタンを Apple の決まりに合わせる直し（10.）が済む前に、画面とアプリで
ボタンを出さない（11.・13. を最後にする）。2. の登録に会社の D-U-N-S 番号が要るので、有効にできるのは会社の登記の後です。

1. 上の「Change Email Address」の件名と本文を入れ替える（済んでいれば要らない。メールアドレスの登録の確認のメールになる）
2. Apple Developer Program に登録する（年 99 USD。登録のときは地域の通貨で表示される）。Sign in with Apple は、この有料の
   登録でしか使えない。会社で登録するには、法人として登記した会社の D-U-N-S 番号が要り、屋号は受け付けられないので、会社の
   登記の後になる（`docs/architecture.md` の「まだ決まっていないこと」）
3. Apple Developer の Certificates, Identifiers & Profiles の Identifiers で App ID を作り（識別子は、iOS のアプリのバンドル ID
   （`SAKINI_IOS_BUNDLE_ID`）にする値。例：`jp.example.sakini`）、Capabilities の「Sign in with Apple」を有効にして、主な App ID
   （primary App ID）にする。サーバーへの知らせの窓口（Server-to-Server Notification Endpoint）は空のままにする（Supabase Auth が
   受け取れないため）
4. Identifiers で Services ID を作る（識別子は App ID と別の値。例：`jp.example.sakini.web`）。作った Services ID で
   「Sign in with Apple」を選んで Configure を押し、主な App ID に 3. を選んで、Website URLs に、ドメイン
   `<プロジェクトの ref>.supabase.co` と、戻り先の URL `https://<プロジェクトの ref>.supabase.co/auth/v1/callback`（7. の Supabase の
   画面に出る Callback URL と同じもの）を入れて保存する。画面の欄の分け方は変わることがあるので、操作するときに照らし合わせる
5. Keys で、Sign in with Apple を有効にした鍵を作り（主な App ID に 3. を選ぶ）、鍵のファイル（`AuthKey_<Key ID>.p8`）を
   ダウンロードして、Key ID と、アカウントの Team ID（10文字）を控える。鍵のファイルはパスワードの管理の道具などの安全な場所に
   置き、リポジトリ・AWS・チャットには置かない。なくしたり漏れたりしたら、Apple の画面で無効にして作り直す（主な App ID
   1つに鍵は2つまで）
6. Supabase に入れる秘密の値（client secret。5. の鍵で署名した JWT）を作る。Supabase の資料（下の出典）にある作成の道具に、
   Team ID・Key ID・Services ID と鍵のファイルを入れる（ブラウザの中だけで作り、鍵は外に出ない。Safari では動かないので、
   Chrome か Firefox で）。Apple は、有効期限が6か月より先の値を受け付けない。作った日と期限を控える（14.）
7. Supabase の Authentication → Sign In / Providers の「Apple」を開き、「Enable Sign in with Apple」をオンにし、「Client IDs」に
   4. の Services ID を、「Secret Key (for OAuth)」に 6. の値を入れ、「Allow users without an email」をオンにして保存する
   （メールアドレスを受け取れない人も入れて、ログインのあとで登録してもらう）。画面の Callback URL が 4. で入れたものと同じ
   ことを確かめる。あとで iOS のアプリに端末の Sign in with Apple を作ったら、その App ID を「Client IDs」の2つめ以降に足す
   （Supabase は1つめを Web の入口に使うので、Services ID をいちばん前に置く）
8. Authentication → URL Configuration の Redirect URLs に `sakini://auth/callback` があることを確かめる（Google ログインの 4.。
   なければ、この形のまま足す。`**` を付けない）
9. メールの転送の設定：Services の「Sign in with Apple for Email Communication」の Configure で、Email Sources に
   `<本番のドメイン>`（送り主のアドレスのドメイン。SES の DKIM の署名もこのドメイン）と `mail.<本番のドメイン>`（SES の
   MAIL FROM のドメイン。SPF はこちら）を登録する。登録しないと、転送用のメールアドレスあての Sakini のメールは届かずに
   送り返される。登録したら、表の SPF の確かめが通ったかを見る（Apple の資料は、登録するドメインに SPF の TXT を求めている）。
   `<本番のドメイン>` の直下には SPF の TXT がない（`infra/terraform/app/search_console.tf` の注記）ので、通らないときは、
   直下の TXT に `v=spf1 include:amazonses.com ~all` を足す（同じファイルの records。同じ名前の TXT は1組にまとめる）
10. ボタンを Apple の決まりに合わせる。いまのボタンは文字だけで、ほかのボタンと同じ色。Apple の決まり（Human Interface
    Guidelines）は、自前のボタンには Apple Design Resources で配る Apple のロゴの画像だけを使い、題は「Sign in with Apple」
    「Sign up with Apple」「Continue with Apple」のどれか、ロゴと文字は黒か白、地も黒か白にするよう求めている。ほかのログインの
    ボタンより小さくせず、スクロールしないで見える所に置くことも求めている。オーナーが Apple Design Resources からロゴの画像を
    用意し、ボタンを直す PR を出してから進む（LINE と同じ）
11. Web：GitHub の変数 `NEXT_PUBLIC_AUTH_APPLE_ENABLED` を `true` にし、まだ出していないコミットでデプロイする（3.7。
    出し終えたコミットで動かし直しても、ボタンは出ない）
12. 確かめる（Web）：Apple でサインインすると、同意の画面へ進む。Apple の画面でメールを非公開にした試しのアカウントで、
    ログインの画面から、その転送用のメールアドレスにメールのコードを送り、Apple に登録しているメールアドレスに届くことを
    確かめる（転送用のメールアドレスは、Web の設定の画面に出る）。Apple の画面でキャンセルすると、何も出さずにログインの画面に
    戻る。ログアウトしてもう一度 Apple で入ると、同じアカウントになる。「Appleでのサインインに失敗しました」と出て入れない
    ときは、Supabase のダッシュボードの Auth のログで、どこで断られたかを見る（6. の値の期限も見る）。すぐに直せないときは、
    変数を `false` に戻して、まだ出していないコミットでデプロイする
13. アプリ：EAS の環境変数 `EXPO_PUBLIC_AUTH_APPLE_ENABLED` を `true` にし（3.15 の 4. の表）、アプリの更新（3.15）か
    ビルドで配る。ネイティブの部分は変わらないので、更新で足りる。Android で 12. と同じことと、ログインのあとアプリに
    戻ることを確かめる
14. 6. の値を、期限の前に作り直して入れ替える（作り方は 6.・7. と同じ）。期限が切れると、Apple でのサインインができなくなる。
       Supabase の資料は、6か月ごとにカレンダーに予定を入れるよう勧めている。ダッシュボードは期限まで7日を切った値を受け付け
       ないので、余裕を持って（たとえば5か月ごとに）入れ替える

- メールのコードで登録した人が、同じメールアドレス（Apple に登録しているもの）の Apple で入ると、Supabase が自動で同じ利用者に
  まとめます（Google・X・Facebook と同じ。Supabase は Apple から受け取ったメールアドレスを確かめ済みとして扱う。Supabase Auth
  のソースで確かめた）。メールを非公開にして転送用のメールアドレスで入った人は、本来のメールアドレスで（メールのコードや
  ほかのログインの方法で）登録した利用者とは、別の利用者になります
- 偽の Apple の E2E は作っていません（Supabase の apple は行き先を本物の Apple から差し替えられない。`supabase/config.toml` の
  注記）。本物の Apple の画面・キャンセルの戻り方・メールアドレスの受け取り・転送用のメールアドレスへの配信・アプリへの戻りは、
  12.・13. で初めて確かめます（`docs/architecture.md` の「まだ決まっていないこと」）
- Apple は、名前を初めてサインインしたときだけ渡します（Apple の資料）。Supabase の資料は、この形（ブラウザでのログイン）では
  名前を受け取れないとしていますが、Supabase Auth のソースは、初めてのときに Apple が送る名前を保存します。どちらでも、名前は
  使いません（プライバシーポリシーの 1.）
- Apple の Web の画面でキャンセルすると、Apple は `user_cancelled_authorize` を返し、Supabase を通って戻ってくるので、何も
  出さずにログインの画面に戻します。Apple の端末で出る、端末の仕組みのサインインの画面を閉じたときは、戻り先へ戻りません
  （Apple の開発者フォーラムの、Apple の担当者の回答。仕様どおり）。その人は、ブラウザの戻るか、アプリならブラウザを閉じて
  ログインの画面に戻ります
- 利用者が Apple の側で転送を止めたり、Sakini との連携をやめたり、Apple のアカウントを消したりしたときの Apple からの知らせ
  （サーバーへの知らせ）は、Supabase Auth が受け取れないので受け取っていません（3.）。転送を止めた人には、Sakini のメールが
  届かなくなります
- 退会のときに、Apple のトークンを取り消す（Apple の側の連携を外す）仕組みは作っていません。Apple は、App Store のアプリでは
  退会のときに取り消すよう求めているので（TN3194）、iOS のアプリを出すときに作ります（`docs/architecture.md` の
  「まだ決まっていないこと」）
- Web だけで使えるか：Apple の資料（Configuring your environment for Sign in with Apple）は、Web で使うには、Sign in with Apple を
  使うアプリが App Store にあることを求めています。一方、Web の設定の手順（Configure Sign in with Apple for the web）が求めるのは
  主な App ID との結び付けで、App Store に出していない App ID で動くかは、開発者フォーラムでも報告が分かれています（2026-12-06 に
  調べた）。iOS のアプリより先に有効にするときは、2.〜9. のあとに Web で試し、動かなければ iOS のアプリと一緒に出します
- iOS では出していません。iOS で出すときは、ブラウザを開くいまの形ではなく、端末の Sign in with Apple（`expo-apple-authentication`
  で受け取った ID トークンを、Supabase の `signInWithIdToken` に渡す）にする予定です（`docs/architecture.md` の「まだ決まっていない
  こと」）。iOS の Google・LINE・X・Facebook のボタンも、それを作ってから出します（App Store の審査ガイドライン 4.8）
- Google Play のデータ セーフティ：Google・LINE・X・Facebook と同じく、新しく申告するものはないと考えています（Apple から受け取る
  情報は、Apple から Supabase へ直接渡る）。Play Console で申告するときに、この判断も確かめます
- 出典（2026年12月6日に調べた。Apple の資料は、この作業の環境から開いて中身を確かめた。開発者フォーラムは直接は開けず、検索の
  結果などで確かめた。Supabase の資料は、リポジトリの原稿とダッシュボードのソースで確かめた）：
  [Supabase の Sign in with Apple](https://supabase.com/docs/guides/auth/social-sign-in/auth-apple)、
  [Apple の Configure Sign in with Apple for the web](https://developer.apple.com/help/account/capabilities/configure-sign-in-with-apple-for-the-web/)、
  [Apple の Configuring your environment for Sign in with Apple](https://developer.apple.com/documentation/signinwithapple/configuring-your-environment-for-sign-in-with-apple)、
  [Apple の Configure private email relay service](https://developer.apple.com/help/account/capabilities/configure-private-email-relay-service/)、
  [Apple の Creating a client secret（期限は6か月まで）](https://developer.apple.com/documentation/accountorganizationaldatasharing/creating-a-client-secret)、
  [Apple の Request an authorization to the Sign in with Apple server（form_post・名前・キャンセル）](https://developer.apple.com/documentation/signinwithapplerestapi/request-an-authorization-to-the-sign-in-with-apple-server.)、
  [Apple の Human Interface Guidelines の Sign in with Apple](https://developer.apple.com/design/human-interface-guidelines/sign-in-with-apple)、
  [Apple の TN3194（退会とトークンの取り消し）](https://developer.apple.com/documentation/technotes/tn3194-handling-account-deletions-and-revoking-tokens-for-sign-in-with-apple)、
  [Apple の Supported capabilities (iOS)](https://developer.apple.com/help/account/reference/supported-capabilities-ios/)、
  [Apple Developer Program の登録](https://developer.apple.com/programs/enroll/)、
  [Apple の D-U-N-S 番号](https://developer.apple.com/help/account/membership/D-U-N-S/)、
  [Apple の開発者フォーラム（端末のサインインの画面でのキャンセル）](https://developer.apple.com/forums/thread/122458)、
  [Apple の開発者フォーラム（Web だけで使うときの主な App ID のエラーの報告）](https://developer.apple.com/forums/thread/128997)

**DB・API キー・組織の守り（設計判断 108）**

1. データベースの設定の「SSL Configuration」で、SSL を使わない接続を断る（Enforce SSL on incoming connections）
2. データベースの設定の「Network Restrictions」で、DB に直接つなげる IP を AWS の NAT の IP だけにする
   - IP は `terraform -chdir=infra/terraform/app output nat_public_ips` で出る。それぞれに `/32` を付けて IPv4 の欄に入れ、IPv6 は足さない
     （毎晩のバックアップは Session pooler に IPv4 でつなぐ。10.1）
   - 画面・アプリ・ワーカーが使う API（HTTPS）は、この制限を受けない
   - デプロイの前のマイグレーション（3.7。設計判断 199）も、毎晩のバックアップと同じく、NAT の IP から Session pooler につなぐので、
     この許可で足りる
   - マイグレーションを当てるときだけ、作業するパソコンの IP（IPv6 も使っているならそれも）を足し、終わったら外す。
     許可は入れた一覧で置き換わるので、足すときは NAT の IP も一緒に入れる
   - 設定したら、10.1 の手順でバックアップを一度手で動かし、写しができることを確かめる
3. 「Settings → API Keys」で、旧来の鍵（`anon` と `service_role`）を無効にする。Sakini は publishable と secret の鍵だけを使う（無効にしても元に戻せる）
4. Supabase のアカウントに二要素認証（MFA）を設定し（認証アプリを2つ登録しておく）、組織の「Security」で「Require MFA to access organization」をオンにする（Pro 以上）

本番では、2026-11-26 に 1・3 とアカウントの二要素認証を済ませました。2 は、AWS の本番を作って NAT の IP が決まってからです。

**やり取りの受け取りを Broadcast に移す（設計判断 179）**

やり取りの画面は、本マッチングの自分のチャンネル（非公開）で、DB のトリガーが送る知らせ（メッセージの id だけ）を受け取ります
（しくみと負荷試験は「8. 運用」のメッセージの受け渡しの負荷）。次の順で移し、最後に公開チャンネルを閉じます。

1. マイグレーション `20261203150000_message_broadcast.sql`（知らせのトリガー、`realtime.messages` の受け取りの決まり、
   Postgres Changes での配信をやめる）を上の手順で本番に当て、**続けて画面をデプロイする**。当ててから新しい画面が出るまでと、
   前の版のアプリでは、開いているやり取りにお相手のメッセージがすぐには出ない（画面を開き直す・アプリを前面に戻すと出る。
   購読に失敗すると、最大30秒ごとに購読し直す）
2. 新しい版のアプリを配る。前の版を配っていたら、ストアで新しい版が出そろってから、アプリの最低バージョン
   （「8. 運用」。設計判断 78）を新しい版に上げる
3. Web とアプリで、開いているやり取りにお相手のメッセージがすぐ出ることと、運営がメッセージを非表示にすると2人の画面で
   替わることを確かめる。本番の DB には、誰かが Realtime につなぐまで知らせの日ごとの置き場所（`realtime.messages` の
   区分）がない（2026-12-03 に確かめた）。最初に誰かがやり取りの画面を開いたときに Realtime が作る。それまでと、誰も
   つないでいない間の送信では、DB のログに `WarnSendingBroadcastMessage` の警告が出るが、メッセージは保存される（聞く人が
   いないので、知らせを捨てるだけ）
4. ダッシュボードの Realtime の設定（`https://supabase.com/dashboard/project/<プロジェクトの ref>/realtime/settings`）で
   「Allow public access」を切る（非公開チャンネルだけにする）。切った後も 3. が同じく動くことを確かめる。
   動かなければ、オンに戻すと元どおりになる
5. 数日後、プロジェクトの Realtime のレポートで、Broadcast Events が出ていて、Postgres Changes Events が出ていないことを確かめる

本番では、2026-12-05 に 1. を済ませました（アプリはまだ配っていないので、2. は要りません）。3. は、本物の2人のやり取りが
できてから確かめます。事前登録の間のやり取りは、テスト用アカウントと架空の利用者のあいだだけで、新しいメッセージの知らせは
お相手（架空の利用者）のチャンネルにだけ届くため、確かめられません。4.・5. はその後です。

**同じメールの受信箱の別名での二重登録を止める（設計判断 185）**

1. マイグレーション `20261204120000_email_inbox_duplicates.sql` を上の手順で本番に当て、**続けて画面をデプロイする**（3.7）。
   画面はログインのあと毎回 DB 関数 `my_duplicate_account` を呼ぶので、マイグレーションが先（逆の順だと、ログインのあとの
   画面が開けない）。当てたときに、いまの利用者全員の受信箱の鍵を記録する
2. オーナーが別名のメールアドレス（`+` を付けたもの・Gmail の「.」の位置を変えたもの）で作ったアカウントは、審査用・
   テスト用（7. の「事前登録の間の挙動テスト」）・運営者でなければ、メールアドレスを後から確かめたほうが
   「すでに登録されています」で止まる。使い続けるなら、運営の画面「挙動テスト」でテスト用アカウントにする（止まっていても
   指定できる）か、`scripts/change-email.mjs`（「8. 運用」のメールアドレスの変更）で別の受信箱のメールアドレスに変える
3. 前の版のアプリでは、止められた人は同意の画面まで進み、同意を送ると「すでに登録されています」と断られる（先へは進めない）

本番では、2026-12-05 に 1. を済ませました。当てる前に、同じ決まりで数えて、止められるアカウントは0件でした
（同じ受信箱のアカウントは、架空の利用者・テスト用アカウント・運営者だけで、どれも数えない）。

## 3. AWS

### 3.1 はじめに用意するもの

- AWS のアカウント。ふだんの操作にルートユーザーは使わず（ルートユーザーには MFA を付ける）、IAM Identity Center などの管理者で操作する。
  ふだんは見るだけの権限で入り、管理者の権限は作業のときだけ使う（下の「ふだんの権限と管理者の権限」）
- 本番のドメインと、それを置く Route 53 のホストゾーン（ゾーンの ID を控える）。用意の仕方は次の「ドメインを用意する」
- 手元に Terraform（1.10 以降）と AWS CLI v2。`aws sts get-caller-identity` で、使うアカウントに入れていることを確かめる

**ふだんの権限と管理者の権限（設計判断 151）**

パソコンやログインを乗っ取られたときに届く範囲を小さくするため、IAM Identity Center の許可セット（Permission sets）を2つ使い分けます。

1. ルートユーザーと、Identity Center の利用者に MFA が付いているかを確かめる（Identity Center の Settings → Authentication で、
   サインインのたびに MFA を求める設定にする）
2. **見るだけ（ふだん）**：許可セットを作り、AWS の管理ポリシー `ViewOnlyAccess` を付ける（資源の一覧と設定を見るための権限で、
   `ReadOnlyAccess` より狭く、S3 のファイルの中身は読めない）。見たい画面が見られなければ、その画面の読み取りの権限だけを足す
3. **管理者（作業のときだけ）**：今の管理者の許可セットの「Session duration」を1時間にする。`terraform plan`・`apply`、秘密の値の入れ直し、
   設定の変更は、こちらで入る
4. 両方の許可セットに、次のインラインポリシーを付け、東京（`ap-northeast-1`）と `us-east-1`（請求・IAM などの全体のサービスが使う）の
   外では何もできないようにする。Identity Center の地域（コンソールの右上）がこの2つでないときは、その地域も足す
   （足さないと、管理者でも Identity Center の設定を変えられなくなる）。ルートユーザーには効かないので、ルートの MFA が大事
5. 自分の利用者に2つの許可セットを割り当て、ふだんはアクセスポータルで見るだけの方を選ぶ。CLI は `aws configure sso` で
   プロファイルを2つ作り、作業のときだけ管理者のプロファイルを使う

```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Sid": "DenyOutsideUsedRegions",
      "Effect": "Deny",
      "Action": "*",
      "Resource": "*",
      "Condition": {
        "StringNotEquals": { "aws:RequestedRegion": ["ap-northeast-1", "us-east-1"] }
      }
    }
  ]
}
```

**ドメインを用意する（設計判断 111）**

Route 53 で買います。買うと同じ名前のホストゾーンができ、ネームサーバーもそこへ向きます。サイトの住所はドメインそのもの
（例：`https://sakini.example.jp`）にし、`www.<ドメイン>` で開いた人はドメインへ転送します（Terraform の `redirect_www`。既定でオン）。

1. Route 53 の「Registered domains」→「Register domains」で名前を探し、連絡先を入れて申し込む。自動更新は既定でオン（切らない）。
   `.jp` は日本国内に住所がある個人・組織だけが取れます。Route 53 の `.jp` では、WHOIS の連絡先を隠す機能（プライバシー保護）は使えません
2. 登録者のメールアドレスに届く確認のリンクを開く。期限はドメインの種類によって3〜15日で、開かないとドメインが止まります。
   進み具合は「Domains」→「Requests」で見られます
3. 承認されたら、「Hosted zones」にできた同じ名前のゾーンの「Hosted zone ID」（`Z` で始まる）を `route53_zone_id` に入れる。
   同じ名前のゾーンを自分で作らない（ドメインが向いていないゾーンにレコードを作っても効かない）

ほかの会社で買ったドメインを使うときは、Route 53 で公開のホストゾーン（Public hosted zone）を作り、その NS レコードの4つの
ネームサーバーを、買った会社の画面でドメインのネームサーバーに入れます（反映に最大で2日ほど）。メールなどで使っている
ドメインなら、先に今の DNS のレコード（MX など）をゾーンに写します。Cloudflare で買ったドメインは、ネームサーバーを
Cloudflare 以外に向けられないので使えません。向いたかは `dig NS <ドメイン> +short` で、ゾーンの NS と同じ4つが返ることで確かめます。

### 3.2 Terraform の状態を置く S3 バケット（最初に1回だけ）

```bash
terraform -chdir=infra/terraform/bootstrap init
terraform -chdir=infra/terraform/bootstrap apply -var bucket_name=<世界で一意の名前（例：sakini-tfstate-<アカウントID>）>
```

版の保存・暗号化・公開の禁止・HTTP の拒否を付けたバケットができます。このバケットの状態だけは手元（`bootstrap/terraform.tfstate`）に残ります。
手元のファイルは消さずに保管します（中に秘密はありません）。

### 3.3 Terraform で作る

```bash
cd infra/terraform/app
cp backend.hcl.example backend.hcl            # bucket に 3.2 のバケットの名前を入れる
cp terraform.tfvars.example terraform.tfvars  # ドメイン・ゾーンの ID・Supabase の URL・運営の宛先など
terraform init -backend-config=backend.hcl
terraform plan -out=plan.tfplan
terraform apply plan.tfplan
```

作られるもの（`infra/terraform/app/*.tf`）：

- VPC（2つのアベイラビリティゾーン。公開のサブネットにロードバランサーと NAT、非公開のサブネットに ECS のタスク）、VPC フローログ。
  VPC の既定のセキュリティグループは使わないので、規則を空にする（設計判断 115）
- ロードバランサー（HTTPS。TLS 1.2 以上、HTTP は HTTPS へ転送、形のおかしいヘッダーは捨てる）と ACM の証明書、ドメインの A レコード。
  `www.<ドメイン>` の A レコードと、www からドメインへの転送（`redirect_www`）。
  アクセスの記録は S3 に残し、ほかのログと同じ日数（`log_retention_days`）で消す（`alb_access_logs`。設計判断 115）
- WAF（同じ IP から5分間に3000回まで、悪い評判の IP、よくある攻撃、既知の悪い入力。ログは CloudWatch Logs に、Cookie と Authorization は伏せて残す）。
  管理画面（`/admin`・`/api/admin`・`/operator`）は、決めた国と IP からだけ開ける（下の「管理画面を開ける場所」。設計判断 150）

**管理画面を開ける場所（設計判断 150）**

運営者のメールと二要素認証のコードを盗まれても、決めた場所の外からは管理画面に入れないようにします。既定は日本からだけです
（`admin_allowed_countries = ["JP"]`）。家や事務所の IP が固定なら、`terraform.tfvars` に次のように書いて `terraform apply` すると、
日本から、かつその IP からだけになります。IP は個人の情報なので、`terraform.tfvars`（コミットしない）の外に書きません。

```hcl
admin_allowed_cidrs = ["203.0.113.10/32"] # 今の IP は、家のネットワークから https://checkip.amazonaws.com を開くとわかる
```

- 書いた IP の外（スマートフォンの回線など）からは、管理画面が開けません。止めると 403 を返し、WAF のログ
  （`aws-waf-logs-sakini-production`）に `admin-restrict` が出ます。利用者の画面には影響しません
- IP が変わったときや、別の場所から開くときは、`terraform.tfvars` を直して `terraform apply` します（数分で効く）。急ぐときは
  AWS のコンソールの WAF → IP sets → `sakini-production-admin-allowed` に今の IP を足し、あとで `terraform.tfvars` にも書きます
  （書かないと、次の `apply` で消えます）
- 海外から開くときは、その国を `admin_allowed_countries` に足します（IP を書いているなら、その場所の IP も足す）。
  どちらも空にすると、絞り込みを止めます（`admin_allowed_countries = []`。戻すのを忘れない）
- 日本の中継（VPN など）を使われると国の絞り込みはすり抜けられるので、二要素認証と操作の記録はそのまま守りの中心です
- ECR（画面・ワーカー・マイグレーションのイメージ。載せたときに脆弱性を調べる。`main` 以外のタグは上書きできない）
- ECS（画面1つ〜4つ・ワーカーの内部API 1つ・日次バッチのタスク定義）、Service Connect、CPU による画面の数の増減
- デプロイの前にマイグレーションを当てるタスク（`migrate.tf`。DB の接続先だけを読み、タスクのロールは持たない。3.7。設計判断 199）
- EventBridge Scheduler（毎晩1時、日本時間。`batch_schedule` で変え、`batch_cron` も同じ時刻にする。設計判断 197）と、
  未読のメッセージのメール通知・AIマッチングの始まりと AI どうしの会話の終わりの知らせ・返事の期限の前などのお知らせ（10分ごと。`message_notifications_schedule`）、
  運営への通知（通報の急増・審査の滞留。1時間ごと。`ops_alerts_schedule`）、3・6・12か月のプランの更新の前のお知らせ
  （毎日10時。`renewal_reminders_schedule`。止めるときは `enable_renewal_reminders = false`。設計判断 133）
- Secrets Manager の入れ物（値は空。次の手順で入れる）
- Amazon SES（ドメインの確認の DKIM、送り元のドメイン `mail.<ドメイン>`、DMARC）
- GuardDuty と CloudTrail（組織でまとめて有効にしているなら `enable_guardduty`・`enable_cloudtrail` を false）
- 運営への通知（`alerts.tf`）：画面の 5xx、正常な画面のタスクがない、ワーカーのタスクが動いていない、
  WAF が同じ IP からの多すぎるアクセスを止めた（設計判断 183）、夜のバッチの失敗、デプロイの前のマイグレーションの失敗（設計判断 199）、
  GuardDuty の重い検出を、SNS で `alert_email`（空なら `mail_operator_to`）にメールする。月の予算（`monthly_budget_usd`、既定 $200）の
  8割を超えたときと、超えそうなときにもメールする。**apply の後に届く SNS の確認メールのリンクを開く**（開くまで届かない）
- GitHub Actions がデプロイに使うロール（このリポジトリの main ブランチだけ。イメージを載せること、マイグレーションのタスクを
  動かしてそのログを読むこと、サービスを入れ替えることだけができる。DB の接続先の秘密は読めない）

最初の `apply` の直後は、イメージも秘密の値もまだないため、ECS のタスクは起動に失敗します（3.7 のデプロイで直ります）。
出力は `terraform output` で見られます（次の手順で使います）。

### 3.4 秘密の値を入れる

値はコマンドの引数にもシェルの履歴にも残さないよう、標準入力から渡します。

```bash
for name in supabase-secret-key supabase-secret-key-worker supabase-secret-key-backup worker-shared-secret anthropic-api-key mail-smtp-url stripe-secret-key stripe-webhook-secret database-url account-signal-secret; do
  read -rs -p "$name: " value && echo
  printf '%s' "$value" | aws secretsmanager put-secret-value --region ap-northeast-1 \
    --secret-id "sakini/production/$name" --secret-string file:///dev/stdin >/dev/null
done
unset value
```

- `supabase-secret-key`（画面）・`supabase-secret-key-worker`（ワーカーと日次バッチ）・`supabase-secret-key-backup`（毎晩のバックアップ）は、
  Supabase のダッシュボードの Project Settings → API Keys で、secret キーを部品ごとに別に作った値（名前は `web`・`worker`・`backup` など。
  設計判断 152）。部品ごとに分けると、どれかから漏れたときに、その鍵だけを作り直せばよい（Supabase も部品ごとに分けるよう勧めている）。
  `terraform.tfvars` の `separate_supabase_secret_keys = true`（`terraform.tfvars.example` のとおり）で、部品ごとの鍵を使う
- `worker-shared-secret` と `account-signal-secret` は、それぞれ `openssl rand -hex 32` で作った値。
  `account-signal-secret` は端末と通信元と、年齢確認の氏名と生年月日と、知り合いを避ける名前を鍵付きのハッシュにする鍵
  （設計判断 100・188・207）。変えると、それまでの記録や、承認した人と利用停止の人の氏名の符号、知り合いを避ける登録と
  照らし合わせられなくなるので、一度入れたら変えない。入っていないと、知り合いを避ける名前の登録を受け付けない（Sentry に知らせる）
- `mail-smtp-url` は次の「メール（Amazon SES）」で作る。Stripe の2つは「4. Stripe」で作る（まだなら仮の値を入れ、後で入れ直す）
- `database-url` は Supabase の DB の接続先（Session pooler。パスワード入り）。毎晩のバックアップ（10.1）と、デプロイの前の
  マイグレーション（3.7。設計判断 199）だけが読む
- 値を変えたら、ECS のタスクを入れ替える（3.7 のワークフローか、`aws ecs update-service --force-new-deployment`）。動いているタスクは古い値のまま
- 漏れたときの差し替えの順番と、鍵ごとの作り直し方は `docs/incident-response.md` の 2.

#### Supabase の secret キーを部品ごとに分ける（今の本番を切り替えるとき。設計判断 152）

`separate_supabase_secret_keys` を書いていない本番は、画面・ワーカー・日次バッチ・バックアップが同じ鍵（`supabase-secret-key`）を
使っています。次の順で分けます（Secrets Manager の入れ物が2つ増え、月 約 $0.8）。

1. この版で `terraform apply` すると、空の入れ物 `supabase-secret-key-worker` と `supabase-secret-key-backup` ができる
   （まだどの部品も使わない）
2. Supabase のダッシュボードの Project Settings → API Keys で、secret キーを2つ作る（名前は `worker` と `backup`）
3. 2つの値を入れる（上の入れ方で、`for name in supabase-secret-key-worker supabase-secret-key-backup; do` にする）
4. `terraform.tfvars` に `separate_supabase_secret_keys = true` を書いて `terraform plan` し、変わるのがワーカー・日次バッチ・
   バックアップのタスクの定義と、実行のロールの読める秘密だけであることを確かめてから `terraform apply`。ワーカーは新しい鍵の
   タスクに入れ替わる。日次バッチと定期のタスクは、次に動くときから新しい鍵を使う
5. 確かめる：ワーカーのタスクが動いている（ECS のコンソールの `worker` サービスの「実行中のタスク」が1）。バックアップを手で1回
   動かして成功する（10.1 の 4.）。翌朝、日次バッチのログ（ロググループ `/sakini/production/batch`）にエラーがない
6. 今の鍵（ダッシュボードの一覧の、前からある secret キー）は、画面と運営のスクリプトだけが使う。どの鍵がどの部品のものかを、
   ダッシュボードの一覧で見分けられるように控えておく

戻すときは、`separate_supabase_secret_keys` を消して `terraform apply` します（どの部品も画面の鍵に戻る）。

### 3.5 メール（Amazon SES）

Terraform がドメインの確認（DKIM）と DNS のレコードを作ります。確認が済んだかは `aws sesv2 get-email-identity --email-identity <ドメイン>`
（`VerifiedForSendingStatus` が true）で確かめます。

1. **本番アクセスの申請**：作ったばかりの SES は、確かめた宛先にしか送れません（サンドボックス）。
   SES のコンソールのアカウントのダッシュボードから、本番アクセスを申請します（用途：会員の登録・ログインと、マッチングのお知らせのメール）
2. **SMTP の認証情報**：SES のコンソールの「SMTP 設定」から SMTP の認証情報を作り、表示されたユーザー名とパスワードを控えます（パスワードは一度しか見られません）
3. **`MAIL_SMTP_URL`**：パスワードに `/` や `+` が入ることがあるので、URL 用に符号化してから組み立て、Secrets Manager に入れます

   ```bash
   read -rs -p "SMTP のパスワード: " pass && echo
   encoded=$(printf '%s' "$pass" | python3 -c 'import sys, urllib.parse; print(urllib.parse.quote(sys.stdin.read(), safe=""))')
   printf 'smtps://<SMTP のユーザー名>:%s@email-smtp.ap-northeast-1.amazonaws.com:465' "$encoded" \
     | aws secretsmanager put-secret-value --region ap-northeast-1 \
         --secret-id sakini/production/mail-smtp-url --secret-string file:///dev/stdin >/dev/null
   unset pass encoded
   ```

   画面（nodemailer）とワーカー（Python）は、どちらも符号化した値を元に戻して使います

4. **Supabase Auth の SMTP**（ダッシュボードの Authentication → SMTP Settings）：ホスト `email-smtp.ap-northeast-1.amazonaws.com`、ポート `465`、
   ユーザー名とパスワード（符号化しない元の値）、送り主 `no-reply@<ドメイン>`、名前 `Sakini`
5. 迷惑メールの報告や宛先の不在が多いと、SES の送信が止められます。SES のコンソールの評価の指標を、ときどき見ます。
   DMARC は `p=none` で始めているので、届き方が落ち着いたら `dmarc_record` を `quarantine` などに強めます

### 3.6 GitHub の変数（デプロイに使う。秘密ではない値だけ）

GitHub のリポジトリの Settings → Secrets and variables → Actions → **Variables** に入れます（Secrets ではなく Variables）。

| 変数                                   | 値                                                          |
| -------------------------------------- | ----------------------------------------------------------- |
| `AWS_REGION`                           | `ap-northeast-1`                                            |
| `AWS_DEPLOY_ROLE_ARN`                  | `terraform output github_deploy_role_arn`                   |
| `ECS_CLUSTER`                          | `terraform output ecs_cluster`                              |
| `ECR_WEB_REPOSITORY`                   | `terraform output ecr_repositories` の `web`                |
| `ECR_WORKER_REPOSITORY`                | `terraform output ecr_repositories` の `worker`             |
| `MIGRATE_TASK`                         | `terraform output -raw migrate_task` の値（3.7.1）          |
| `AUTO_DEPLOY`                          | `true` で、main の CI が通るたびに出す（3.7.1）             |
| `EAS_PROJECT_ID`                       | EAS のプロジェクトの ID（3.15。アプリの更新とビルドに使う） |
| `EAS_UPDATE`                           | `true` で、画面を出すたびにアプリの更新も出す（3.15）       |
| `NEXT_PUBLIC_SUPABASE_URL`             | `https://<プロジェクトの ref>.supabase.co`                  |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | Supabase の publishable キー                                |
| `NEXT_PUBLIC_SITE_URL`                 | `https://<本番のドメイン>`                                  |
| `NEXT_PUBLIC_AUTH_GOOGLE_ENABLED`      | `false`（2. の Google ログインの 5. で `true`）             |
| `NEXT_PUBLIC_AUTH_LINE_ENABLED`        | `false`（2. の LINE ログインの 8. で `true`）               |
| `NEXT_PUBLIC_AUTH_X_ENABLED`           | `false`（2. の X ログインの 8. で `true`）                  |
| `NEXT_PUBLIC_AUTH_FACEBOOK_ENABLED`    | `false`（2. の Facebook ログインの 9. で `true`）           |
| `NEXT_PUBLIC_AUTH_APPLE_ENABLED`       | `false`（2. の Apple でサインインの 11. で `true`）         |
| `NEXT_PUBLIC_SENTRY_DSN`               | 画面の Sentry の DSN（使わないなら入れない）                |
| `NEXT_PUBLIC_TURNSTILE_SITE_KEY`       | Turnstile のサイトキー（2. の CAPTCHA。使うまでは入れない） |
| `NEXT_PUBLIC_SITE_INDEXING`            | `true` で公開のページを検索に載せる（3.9。告知の日から）    |
| `NEXT_PUBLIC_GA_MEASUREMENT_ID`        | GA4 の測定 ID（3.10。告知の日から入れる）                   |
| `NEXT_PUBLIC_GOOGLE_PLAY_PACKAGE`      | Android アプリのパッケージ名（3.11。公開してから入れる）    |
| `NEXT_PUBLIC_APP_ANALYTICS_ENABLED`    | `true` でアプリの計測をポリシーに書く（3.13）               |

`NEXT_PUBLIC_` の値は、画面のイメージを作るときに埋め込まれます。変えたら、まだ出していないコミットでデプロイします（3.7）。
秘密でない画面の設定（`MAIL_FROM`・`MAIL_OPERATOR_TO`・`STRIPE_PRICE_ID`・`WORKER_URL`）は Terraform が ECS のタスクに入れます。
Actions の **Secrets** には、Expo のアクセストークン `EXPO_TOKEN`（3.15）を入れます（AWS へは OIDC で入るので、AWS の鍵は置きません）。

### 3.7 デプロイ

- **自動**（3.7.1 で始めたあと）：main に入ったコミットの CI（`ci.yml`）が通ると、Deploy to AWS が動いてそのコミットを出します
  （設計判断 199）。マージのたびに、CI（約9分）のあとにデプロイ（約10分の見込み）が動きます
- **手で**：GitHub の Actions → **Deploy to AWS** → Run workflow（ブランチは main）

どちらも次の順に進みます。

1. 画面・ワーカー・マイグレーションのイメージを作り、コミットのタグで ECR に載せる
2. マイグレーションのタスク（`infra/migrate`。Terraform の `migrate.tf`）で、まだ当てていないマイグレーションを本番の DB に当てる。
   1本ずつトランザクションで当てて記録し、失敗したらその1本は当てる前に戻って止まる。ここで止まったら、画面とワーカーは
   前の版のまま（`main` のタグも付け替えないので、日次バッチも前の版で動く）。運営にメールが届く
3. 画面とワーカーのイメージに `main` のタグを付け、ECS のサービスを入れ替えて、落ち着くまで待つ。新しい版が落ち着かないと、
   ECS が前の版に自動で戻し（deployment circuit breaker）、ワークフローは失敗になる（マイグレーションは当てたまま）
4. 画面を入れ替えたとき（`target` が `all` か `web`）は、試験用のアプリへ同じコミットの更新を出す（変数 `EAS_UPDATE` が
   `true` のとき。3.15）。失敗しても、画面とワーカーはそのまま（このジョブだけ「Re-run failed jobs」でやり直せる）

- 自動のとき、CI が終わるまでに main に新しいコミットが入っていたら、古い方は出しません（新しいコミットの CI が通ったら、そちらを出す）。
  デプロイは1つずつ動き、待っている間に新しいデプロイが来たら、待っていた方はやめて新しい方を出します（動いている方は止めない）
- 手で今の main を出すときは、そのコミットの CI が通っているかを最初に確かめ、通っていなければ止まります（設計判断 68。
  戻すとき（`rollback_to`）は確かめません）
- `target`（手のとき）：`all`（画面とワーカー）・`web`・`worker`・`migrate`（マイグレーションを当てるだけで、入れ替えない）。
  マイグレーションは、どれを選んでも先に当てます。変数 `MIGRATE_TASK` がないときは、当てずに出して警告を出します
  （自動のときと `migrate` のときは止まる）
- イメージは、コミットごとに一度だけ作ります。そのコミットのイメージが ECR にもうあるときは作り直さず、それを出します
  （コミットのタグは上書きできません）。そのため、変数（3.6）を変えたあとに、出し終えたコミットで動かし直しても、変えた値は入りません。
  変数を変えたら、新しいコミットを main に入れ、その CI が通ってから動かします（自動のデプロイを始めていれば、CI が通ると出ます。
  入れる変更がないときは、空のコミット（`git commit --allow-empty`）の PR でも構いません）。変えたのが `NEXT_PUBLIC_` だけなら、
  手で動かすときの `target` は `web` で足ります
- main の CI が通らない間（直った版のない脆弱性で、依存パッケージの検査が落ちるときなど）に、変えた `NEXT_PUBLIC_` の値を
  今のコミットのまま出すときは、ECR の `sakini/web` から、そのコミットのタグだけを人が消してから、`target` を `web` にして
  動かします。同じコミットで画面のイメージを作り直して出します（2026-12-12 に GA の測定 ID で行いました）。消す前に、
  そのイメージに `main` のタグも付いていることを確かめ（AWS CloudShell で
  `aws ecr describe-images --region ap-northeast-1 --repository-name sakini/web --image-ids imageTag=main` の `imageTags`）、
  `aws ecr batch-delete-image --region ap-northeast-1 --repository-name sakini/web --image-ids imageTag=<コミット（40桁）>`
  で消します。`main` のタグが残るのでイメージは消えず、本番はそのまま動きます。ECR のコンソールの「削除」は、`main` の
  タグごとイメージを消すので使いません。デプロイのロールには消す権限がありません。アプリの更新（3.15）も、同じ中身で
  もう一度出ます
- マイグレーションが失敗したとき：ワークフローのログ（「マイグレーションを当てる」）か、CloudWatch Logs の `/sakini/production/migrate`
  で原因を見ます。当てたマイグレーションは書き換えず、直すマイグレーションを足して main に入れます（その CI のあとに、もう一度当てる）。
  タスクが15分を超えたら止めて失敗にします（当てている途中の1本は、当てる前に戻る）
- 入れ替えに失敗したときは、ECS が前の版に自動で戻します。ECS のサービスのイベントと CloudWatch Logs で原因を見ます
- 日次バッチは、次の実行から新しいイメージを使います
- **戻す**：`rollback_to` に戻したいコミット（40桁）を入れて動かすと、そのコミットのイメージを `main` に戻して入れ替えます（作り直しません）。
  試験用のアプリにも、そのコミットのアプリの中身を更新として出し直します（3.15）。
  **マイグレーションは戻しません**（当てたものは戻せない）。そのため、マイグレーションは1つ前の版のコードとも動くように書きます
  （列や表を消す・名前を変えるときは、先に使うのをやめたコードを出し、次のマイグレーションで消す）。戻す前に、変数 `AUTO_DEPLOY` を
  `false` にします（戻している間に新しいコミットの CI が通ると、戻したものの上に新しい版を出すため）。直したら `true` に戻します
- 構成（タスクの数・CPU・設定の値など）を変えるときは、`terraform.tfvars` を直して `terraform apply` します。タスク定義が変わると、ECS が入れ替えます
- デプロイのロール（`github.tf`）を取れるのは、このリポジトリの main の、このワークフロー（`deploy-aws.yml`）のジョブの
  トークンだけです（トークンの `sub` と `job_workflow_ref` を見る。設計判断 231）。評価のワークフローなど、main のほかの
  ワークフローのトークンでは取れません。これを入れた版をはじめて当てるときは、`terraform plan` で、変わるのが
  デプロイのロールの信頼の条件（`job_workflow_ref` の1つが増える）と、まだ当てていないほかの変更だけであることを
  確かめてから `terraform apply` し、このワークフローを `target` を `migrate` にして手で動かして、「AWS に OIDC で入る」が
  通ることを確かめます。ワークフローのファイルの名前を変えたら、`github_deploy_workflow_ref` も変えて `terraform apply`
  します。「AWS に OIDC で入る」が「デプロイのロールに入れませんでした」で止まったら、その上に出るトークンの `sub` と
  `job_workflow_ref` を、ロールの信頼の条件（`github_oidc_subject`・`github_deploy_workflow_ref`）と見比べます
  （戻すときは、1つ前の版の `github.tf` で `terraform apply`）。本番では、2026-12-14 の 15:00 に当て（plan は 0 追加・
  1 変更・0 削除。当てたあとの plan は変更なし）、続けて手で動かした回（`8407280`）で、「AWS に OIDC で入る」と
  マイグレーションが通りました（ログは「Remote database is up to date.」で終わった）
- 毎晩の日次バッチの AI どうしの発言で考える量は `batch_agent_thinking`（既定 high。設計判断 219・222）です。変えるときは
  `terraform apply` だけで、次の日次バッチから効きます（日次バッチのタスク定義が新しい版になり、予定もそれを指します。
  イメージの作り直しは要りません）。サンプル会話（ワーカーの常駐のサービス）は、いつも考えずに返します
- 画面からワーカーへの1回の要求を、間の Service Connect が待つ秒数は `worker_request_timeout_seconds`（既定120秒。設計判断 165）です。
  これを入れた版をはじめて当てるときは、`terraform apply` のあとにこのワークフローを `target` を `all` にして動かし、
  画面とワーカーの両方を入れ替えます（両方のタスクの Service Connect に、新しい設定を行き渡らせるため）
- コンテナの根のファイルシステムは読み取り専用で、書けるのは `/tmp` だけです（設計判断 149）。`/tmp` の持ち主はイメージで
  決めているので、これを入れた版をはじめて当てるときは、先にこのワークフローでイメージを作り直してから `terraform apply` します
  （古いイメージのままだと `/tmp` に書けず、毎晩のバックアップが失敗します）。当てたら、10.1 の 4. のとおりバックアップを
  一度手で動かし、写しができることを確かめます

#### 3.7.1 自動のデプロイを始める（1回だけ。設計判断 199）

1. この版で `terraform plan` し、増えるのがマイグレーションのもの（ECR の `sakini/migrate`、ロググループ `/sakini/production/migrate`、
   実行のロール、タスク定義、セキュリティグループ、失敗の知らせ）で、変わるのがデプロイのロールの権限・`database-url` の説明と、
   まだ当てていない変更（日次バッチを1時にする変更など。8. の設計判断 197 の 2.）だけであることを確かめてから、`terraform apply` する
2. `terraform -chdir=infra/terraform/app output -raw migrate_task` の値を、GitHub の変数 `MIGRATE_TASK` にそのまま入れる
   （3.6。サブネットとセキュリティグループの ID などで、秘密ではない）
3. Deploy to AWS を、`target` を `migrate` にして手で動かす。今の main のマイグレーションを当て終えていれば、ログが
   「Remote database is up to date.」で終わる（AWS の中から本番の DB につながることと、権限の確かめ）。つながらずに止まったら、
   Supabase の Network Restrictions（2. の「DB・API キー・組織の守り」）と、Secrets Manager の `database-url` を見る
4. GitHub の変数 `AUTO_DEPLOY` を `true` にする。次に main に入ったコミットの CI が通ると、自動で出る。止めるときは `false` にする
5. 最初の自動のデプロイで、CI のあとに Deploy to AWS が動いたこと、出したのが main の先頭のコミットだったこと、マイグレーションと
   入れ替えが終わったことを、Actions の画面で確かめる（GitHub の自動の動き方は、ここで初めて確かめる）

本番では、2026-12-06 に 1.〜4. を済ませた（3. のログは「Remote database is up to date.」で終わった）。5. の最初の自動のデプロイは、
同じ日の 9:30 に PR #213 のマージ（`a0ee9b1`。そのときの main の先頭）で動き、CI のあとの Deploy to AWS（「デプロイ（all・自動）」）が、
マイグレーション・画面とワーカーの入れ替え・アプリの更新（EAS Update）まで成功した。12/7 の朝までの自動のデプロイ19回は、すべて成功した。

### 3.8 確かめる

- `https://<本番のドメイン>/api/health` が `{"status":"ok"}`（DB まで届く）。ロードバランサーは DB を見ない `/api/health/live` で見張っています
- `curl -sI https://www.<本番のドメイン>/login` で、301 と `Location: https://<本番のドメイン>/login` が返る（www の転送。設計判断 111）
- ECS のコンソールで、サービス `web` と `worker` のタスクが動いていること。ログは CloudWatch Logs の `/sakini/production/web`・`/worker`・`/batch`・
  `/migrate`（デプロイの前のマイグレーション）
- ワーカーには外から届かない（公開の URL がない）。オンボーディングの「あなたのAI」のサンプル会話が作れれば、画面からワーカーに届いています
- 日次バッチを手で動かす（サブネットとセキュリティグループは `terraform output batch_network`）：

  ```bash
  aws ecs run-task --region ap-northeast-1 --cluster sakini-production --launch-type FARGATE \
    --task-definition sakini-production-batch \
    --network-configuration 'awsvpcConfiguration={subnets=[<subnet-…>,<subnet-…>],securityGroups=[<sg-…>],assignPublicIp=DISABLED}'
  ```

  結果は管理画面の「バッチと費用」と、ロググループ `/sakini/production/batch`（最後の行に集計の JSON）で確かめます。
  毎晩のバックアップも、同じ形で一度手で動かして確かめます（10.1）。
  ECS のタスクには時間の上限がないので、終わらないときは `aws ecs stop-task` で止めます
  （途中で止めても、完了した組を二重に動かしません。続きは翌日の実行で進みます）

### 3.9 検索への掲載と Google Search Console（設計判断 120）

既定では、どのページも検索に載りません（noindex）。事前登録を告知するときに、次の順で始めます（段取りの B11a）。

1. Google Search Console で、プロパティを追加して「ドメイン」を選び、本番のドメインを入れる。ドメインのプロパティは
   DNS のレコードでしか確かめられないので、画面に出る TXT の値（`google-site-verification=` で始まる）を控える
2. `terraform.tfvars` に `google_site_verification = "<控えた値>"` を入れて `terraform apply` する（Route 53 の
   ドメインの直下に TXT ができる）。Search Console に戻って確認する（DNS が行き渡るまで、時間がかかることがある）
3. GitHub の変数 `NEXT_PUBLIC_SITE_INDEXING` を `true` にして、デプロイし直す（3.7）
4. 確かめる：
   - `https://<本番のドメイン>/robots.txt` に、`Sitemap: https://<本番のドメイン>/sitemap.xml` が出る
   - `/sitemap.xml` に、公開のページ（トップ・料金プラン・運営者情報・安全への取り組み・利用規約・プライバシーポリシー・
     特商法の表記・お問い合わせ・アカウントの削除）が出る
   - 公開のページの HTML に `<meta name="robots" content="index, follow">` が、ログインの画面などに `noindex` が出る
5. Search Console のサイトマップに `https://<本番のドメイン>/sitemap.xml` を送る。URL 検査でトップを調べ、
   登録できる状態かを確かめる

- 検索に載せるのは公開のページだけです。ログイン後の画面・管理画面・ログイン・登録の手続き・招待・待機リスト・
  メールアドレスの変更・利用停止の画面は、noindex のままです（`apps/web/src/lib/indexing.ts`）
- robots.txt で止めるのは API だけです。robots.txt で止めたページは noindex が読まれず、ほかから張られたリンクで
  検索に出ることがあるため、載せない画面も止めません
- 確認の TXT は、確かめたあとも消しません（消すと所有権の確認が外れます）
- やめるときは、`NEXT_PUBLIC_SITE_INDEXING` を外してデプロイし直すと、どのページも noindex に戻ります

### 3.10 Google アナリティクス（設計判断 121）

Web の画面の使われ方を、Google アナリティクス（GA4）で測ります。測定 ID を入れるまでは読み込みません。
スマートフォンのアプリの画面は Web ではないので、この GA では測りません（アプリの計測は Notion #101）。
事前登録を告知するときに、3.9 と一緒に始めます（段取りの B11a）。

1. Google アナリティクスでプロパティとウェブのデータストリームを作り、測定 ID（`G-` で始まる。公開してよい値）を控える
2. データストリームの拡張計測機能の設定（管理 → データの収集と修正 → データストリーム → ウェブストリーム → 拡張計測機能の
   「設定」）で、次の2つをオフにする。ほかの項目（スクロール数・離脱クリック・サイト内検索・動画エンゲージメント・
   ファイルのダウンロード）は、そのままでよい（外へのリンクは Google Play などで番号を含まない。検索のパラメータ・
   YouTube の埋め込み・対象の形式のファイルはない）
   - ページビューの詳細設定の「ブラウザの履歴イベントに基づくページの変更」。オンのままだと、画面を移るたびに、
     お相手やメッセージの番号が入った URL が送られる（Sakini は、番号を消した URL を自分で送る）
   - 「フォームの操作」。フォームの送り先の URL（`form_destination`）が送られる。送り先を書いていないフォーム（メッセージや
     AI との会話の入力欄など、Sakini のほとんどのフォーム）では、送り先は今のページの URL になり、番号が入る
3. 同じウェブストリームで、メールアドレスを送る前に消す設定（Google のヘルプ「[GA4] Data redaction」）がオンかを確かめる
4. Google シグナルのデータ収集は有効にしない。データの保持期間（通常のプロパティは2か月か14か月）を決める
5. GitHub の変数 `NEXT_PUBLIC_GA_MEASUREMENT_ID` に測定 ID を入れて、デプロイし直す（3.7）。プライバシーポリシーの
   「8. 外部送信に関する公表」に、Google アナリティクスの記載が出る
6. 確かめる：
   - GA のリアルタイムのレポートに自分の閲覧が出て、URL が `/proposals/[id]` のように番号を消した形になっている
   - 管理画面（`/admin`）と、アプリの中で開く Web の画面（`?view=app`）では、`www.googletagmanager.com` を読み込まない
   - 測る画面のページのソース（ブラウザの「ページのソースを表示」）の `<head>` に、
     `https://www.googletagmanager.com/gtag/js?id=G-…` のスクリプトが入っている（2026-12-12 の直しから。それより前の版は、
     画面を開いたあとに読み込むため、ソースには入らない）。GA のデータストリームの「テスト」で検出されないときも、
     リアルタイムのレポートに出ていれば計測はできている（「テスト」がどう調べるかは確かめていない）
   - 広告のリンク（`?utm_source=…`。3.12）から開くと、GA の集客のレポートに、その来た元とキャンペーンが出る

- 送るもの・送らないものは `apps/web/src/lib/analytics.ts` で決めています。利用者 ID・メールアドレスは送りません。
  URL の番号と招待コードは決まった文字に置き換え、「?」より後ろは、広告などのリンクに付いた utm の来た元・媒体・
  キャンペーン（決まった形の値だけ）のほかは送りません（設計判断 129）
- 登録の質問票を初めて答えるときは、開いた設問ごとに `questionnaire_question` のイベント（`question_number` は何問目、
  `questionnaire_step` は段の名前）を送ります。答えの中身は送りません（設計判断 136。アプリも同じイベント）。どこで離脱したかは、
  GA の「探索」のファネルや、イベントの数を `question_number` で分けて見ます（カスタム ディメンションに登録すると、レポートで分けられる）
- gtag.js は、測る画面では最初の HTML の `<head>` に、CSP の nonce を付けて置きます（Google のヘルプのとおり。
  `apps/web/src/app/layout.tsx`。どの画面に置くかは `apps/web/src/proxy.ts` が決める）。読み込まない画面から画面の中で
  移ってきたときだけ、画面を開いたあとに読み込みます。CSP には、GA に計測を送る先だけを足します。script-src に
  googletagmanager.com は足しません（`apps/web/src/lib/csp.ts`）
- やめるときは、`NEXT_PUBLIC_GA_MEASUREMENT_ID` を外してデプロイし直します。プライバシーポリシーの記載も、
  解析ツールへ送っていない形に戻ります

### 3.11 Google Play への入手の案内（設計判断 127）

Android アプリを Google Play で公開したら、Web のトップ（一番上と一番下）と公開ページのフッターに、
「Android アプリを Google Play で入手」のボタンを出します。パッケージ名を入れるまでは出しません（公開前に出すと、
開いても見つからないため）。段取りの C2（アプリの公開）のあとに行います。

1. Google Play でアプリが一般に公開されたことを確かめる（クローズドテストの間は入れない）
2. GitHub の変数 `NEXT_PUBLIC_GOOGLE_PLAY_PACKAGE` に、アプリのパッケージ名（アプリを作るときの
   `SAKINI_ANDROID_PACKAGE` と同じ）を入れて、デプロイし直す（3.7）
3. 確かめる：トップのボタンとフッターのリンクを押すと、Google Play のアプリのページが開く

- Google の公式バッジの画像は使わず、文字のボタンにしています。公式バッジに変えるときは、Google のバッジの決まり
  （画像を変えない、周りの余白など）に従って、Google の画像をそのまま置きます
- リンクには `utm_source` と `utm_campaign` を付けます（Google Play のリンクの `referrer` の中に入れる）。
  広告などの utm 付きのリンクから来た人は、その値を引き継ぎます（ほかのページに移っても、同じタブの中では使う）。
  ないときは `sakini_web` と、置いた場所（`top_hero`・`top_bottom`・`footer`）にします。Play Console のレポートで、
  来た元とキャンペーンごとに見られます

### 3.12 広告の効果測定（設計判断 129）

広告などのリンクから来て登録した人を、運営の画面「広告・キャンペーン」（`/admin/campaigns`）で、来た元・媒体・
キャンペーンごとに数えます（登録・利用開始・有料会員）。広告会社のタグ（コンバージョンタグなど）は使いません。
クリック数と費用は、広告会社の管理画面で見ます。

1. 広告のリンク（広告を押したときに開く Sakini の URL）に utm を付ける。値は英数字と `.`・`_`・`-` の64文字まで
   （日本語・空白・ほかの記号は使えず、形が違うと数えない）
   - 例：`https://<本番のドメイン>/?utm_source=google&utm_medium=cpc&utm_campaign=spring-2027`
   - `utm_source`（来た元。これがないと数えない）、`utm_medium`（媒体）、`utm_campaign`（キャンペーン）
   - Google 広告の自動タグ設定（`gclid`）だけでは数えないので、utm も付ける
2. 広告から直接 Google Play のアプリのページを開くときは、Google Play のリンクの `referrer` に、URL の形にした
   utm を入れる（アプリの最初の同意で読む。設計判断 130）
   - 例：`https://play.google.com/store/apps/details?id=<パッケージ名>&referrer=utm_source%3Dgoogle%26utm_medium%3Dcpc%26utm_campaign%3Dspring-2027`
   - Web の Google Play の案内（3.11）は、広告などの utm をこの形で引き継ぐ
3. 確かめる：ふだん使わないブラウザ（または別のブラウザのプロフィール）で広告のリンクを開いて登録し、
   運営の画面「広告・キャンペーン」に、その来た元が1人として出る（確かめた分は、退会しても数に残る）

- Web は、utm 付きのリンクで画面を開くと、サーバーが Cookie（`sakini_attribution`。30日）にしまい、最後に来た
  広告で上書きします。登録（初めて規約に同意したとき）に記録して、Cookie を消します（`apps/web/src/proxy.ts`・
  `/api/consent`）。規約の版が上がったときの同意のし直しでは数えません
- 数えるのは、登録・利用開始（手続きを終えて年齢確認が済んだ）・有料会員（支払いが始まった。無料期間は含めない）です。
  審査用アカウントは数えません。退会した人は、利用者との結び付きを外して、数は残します
- GA にも utm の来た元・媒体・キャンペーンを送るので、GA の集客のレポートで、広告ごとの訪問とページが見られます（3.10）
- アプリ（Android）は、はじめての同意のときに、Google Play がアプリに渡す参照元（install referrer。`expo-application`
  の `getInstallReferrerAsync`）を読み、アプリを入れた時刻とあわせて送ります。入れてから30日を過ぎていれば数えません。
  ストアで見つけて入れた人は、来た元が `google-play`・媒体が `organic` として数えられます
- **データ セーフティ**（アプリの公開の前。段取りの C2）：アカウントと結び付けて、広告の効果の測定に使うので、目的は
  「Advertising or marketing」（Google の説明に「measuring ad performance」を含む）にする。どのデータの種類で申告するか
  （Google の一覧に install referrer の項目はない）は、Play Console で申告するときに確かめる
- やめるときは、変数を外してデプロイし直します

### 3.13 アプリの利用状況の計測（Google アナリティクス for Firebase。設計判断 134）

アプリ（Android）の使われ方を、Google アナリティクス for Firebase で測ります。Google 広告でアプリの宣伝の効果を測るため、
端末の広告 ID も集めます（オーナーの判断 2026-11-27）。Firebase のアナリティクスは無料です。
アプリから送るのは、開いた画面の名前（`/messages/[matchId]` のような決まった名前。番号は入れない）と、登録の質問票で
何問目を開いたか（`questionnaire_question`。Web と同じ。答えの中身は送らない。設計判断 136）だけで、利用者 ID・
メールアドレス・お相手の情報は送りません（`apps/mobile/src/lib/analytics.ts`）。ほかは Firebase が自動で集めます
（アプリごとの ID・広告 ID・開いた回数と時間・はじめての起動と更新・端末の機種と OS・IP アドレスから出すおおよその地域）。
端末の Android ID（SSAID）と、画面の自動の記録は `apps/mobile/firebase.json` で止めています。

1. Firebase のコンソールでプロジェクトを作り、Google アナリティクスを有効にする（Web の GA4 と同じプロパティにまとめるかは、ここで決める）
2. Android のアプリを登録し（パッケージ名は `SAKINI_ANDROID_PACKAGE` と同じ）、`google-services.json` を落とす。
   リポジトリには入れない（`.gitignore` で外している）
3. EAS の環境変数に、ファイルの種類で `GOOGLE_SERVICES_JSON` を作り、`google-services.json` を入れる。ビルドのときにファイルの
   場所が入り、`apps/mobile/app.config.ts` が Firebase の設定を足す。入れないビルドでは、Firebase は動かず何も送らない
   （アプリは、動いているときに Firebase の設定があるかを確かめる。設計判断 200）。入れたら、アプリを作り直す
   （3.15。更新（EAS Update）では替わらない）
4. **アプリを配る前に**、GitHub の変数 `NEXT_PUBLIC_APP_ANALYTICS_ENABLED` を `true` にして Web をデプロイし直す（3.7）。
   プライバシーポリシーの「8. 外部送信に関する公表」に、アプリから送る内容が出る（送る前に公表する。電気通信事業法27条の12）
5. GA の管理画面の「データの収集」で、Google シグナルと広告のパーソナライズを使うかと、データの保持期間を決める
   （Google 広告とつなぐときに見直す）
6. テストの端末で確かめる：`adb shell setprop debug.firebase.analytics.app <パッケージ名>` で debug にし、Firebase のコンソールの
   Analytics → DebugView に、画面の名前（番号の入らない名前）が出ることを見る。終わったら
   `adb shell setprop debug.firebase.analytics.app .none.` で戻す。作ったアプリのマニフェストに、広告 ID の権限
   （`com.google.android.gms.permission.AD_ID`）が入っていることも確かめる（Firebase のライブラリの側で足される。
   ないと、Android 13 以降を対象にしたアプリでは広告 ID がゼロになる）
7. Play Console：
   - 「広告 ID」の申告で、広告 ID を使う（目的は分析と、広告やマーケティング）と答える
   - データ セーフティで、「Device or other IDs」（アプリ インスタンス ID・広告 ID）と「App interactions」（開いた画面）を、
     目的「Analytics」（広告 ID は「Advertising or marketing」も）で集めると申告する。Google の案内では IP アドレスから
     おおよその地域を出すので、「おおよその位置」の目的に「Analytics」を足すかも確かめる。共有にあたるかは、Google の案内
     （Prepare for Google Play's data disclosure requirements）と Play Console の定義で確かめて決める

- やめるときは、EAS の `GOOGLE_SERVICES_JSON` を消してアプリを作り直し、配り終えてから `NEXT_PUBLIC_APP_ANALYTICS_ENABLED` を外す

### 3.14 企業サイト（株式会社 Agent Dynamics。設計判断 181）

運営会社の企業サイトを、サキニと同じロードバランサーと画面のタスクで、別のホスト名（例：`corp.<ドメイン>`）から出します。
ロードバランサーもタスクも増やさないので、毎月決まってかかる費用は変わりません。増えるのは、企業サイトへのアクセスの分の
ロードバランサーと WAF の従量の費用だけです（ACM の証明書と、ロードバランサーへのエイリアスのレコードの問い合わせは無料）。

中身は agent_dynamics のリポジトリ（`public/`）から写して、画面のイメージに入れます（`apps/web/public/corporate`）。
写すのは一番上の階層のファイルだけで、下の階層（`classic/` の案など）は写しません。Next.js が末尾の `/` を外して
転送するので、`/classic/` の中の相対のリンクが崩れるためです。

1. 中身を写す（企業サイトを直したときも同じ）。写したら、プルリクエストでこのリポジトリに入れる

   ```bash
   pnpm --filter @sakini/web corporate:sync ../agent_dynamics   # agent_dynamics のリポジトリの場所
   ```

   `apps/web/public/corporate` が置き換わり、出してよいファイルの一覧（`apps/web/src/lib/corporate-files.ts`）も
   作り直されます。HTML に埋め込みのスクリプトやスタイル（`<script>` の中身・`<style>`・`style=`）があると、
   企業サイトの CSP に合わないので、テスト（`corporate-site.test.ts`）が落ちます

2. デプロイする（3.7）。この時点では `CORPORATE_HOST` が空なので、企業サイトはまだ出ません
3. `terraform.tfvars` に `corporate_domain = "corp.<ドメイン>"`（`domain_name` の下の階層）を書き、3.3 と同じく
   plan・apply する。作られるもの（`infra/terraform/app/corporate.tf`）：
   - 企業サイトの証明書と、その確認のレコード（本番の証明書とは別。HTTPS の受け口に足し、ホスト名で選ばせる）
   - 企業サイトのホスト名の A レコード（ロードバランサーへのエイリアス。証明書を受け口に付けてから作る）
   - 画面のタスクの `CORPORATE_HOST`（タスク定義が新しくなり、画面のタスクが入れ替わる）
4. 確かめる
   - `terraform output corporate_url` の URL を開くと、企業サイトが出る（ブラウザの鍵のマークで、証明書の名前が企業サイトのホスト名）
   - `https://<企業サイトのホスト名>/login` のようなサキニの画面は 404 になる
   - `https://<ドメイン>/corporate/index.html` は 404 になる（サキニのホスト名では、企業サイトのファイルを出さない）

- 企業サイトのホスト名で出すのは、一覧にあるファイルだけです（`/` は `index.html`）。サキニの画面・API・Cookie は
  使いません。CSP は企業サイト用で、読み込み先は自分のファイルと Google Fonts だけです（`apps/web/src/lib/corporate-site.ts`）
- ファイルは画面のサーバーが読んで返します（`apps/web/src/proxy.ts`）。standalone の Next.js では、proxy の書き換え
  （rewrite）の行き先が外のサイトとして扱われ、`public` のファイルに届かないためです
- やめるときは、`corporate_domain` を消して apply します（証明書とレコードが消え、`CORPORATE_HOST` が空になる）

### 3.15 試験用のアプリと、マージごとのアプリの更新（EAS Build・EAS Update。設計判断 200）

本番（本番＝ステージング＝開発）につながる Android のアプリを EAS Build で作り、端末に入れて新しい機能の動きを確かめます。
ふだんの変更は、画面のデプロイ（3.7）のあとに、アプリの JavaScript の更新（EAS Update）として同じアプリに届きます。
アプリを作り直すのは、ネイティブの部分を変えたときと、ビルドに入る値（パッケージ名・プロジェクト ID・Firebase の設定ファイル）を
変えたときだけです。

```
main の CI が通る → Deploy to AWS：マイグレーション → 画面とワーカーの入れ替え → アプリの更新（eas-update.yml）→ EAS
試験用のアプリ（同じ version のビルド）：開いたときに更新を取りに行き、次に開いたときに切り替わる
```

- 更新を出すのは、画面（利用者向けの API）を入れ替えたあと（`target` が `all` か `web`）だけです。アプリの JavaScript が
  サーバーより先に新しくならないようにするためです。`worker`・`migrate` のときと、入れ替えに失敗したときは出しません。
  更新のワークフロー（`.github/workflows/eas-update.yml`）は、Deploy to AWS からだけ動きます
- チャンネルは `production` の1つだけです。端末に直接入れるアプリ（ビルドの設定 `preview`。APK）も、Google Play の内部テストの
  アプリ（`production`。AAB）も、同じ更新を受け取ります（`apps/mobile/eas.json`）
- 更新が届くのは、`app.json` の `version` が同じビルドだけです（`runtimeVersion` の `policy` が `appVersion`）
- アプリが読む公開の値（`EXPO_PUBLIC_*`）は、更新を出すときに EAS の環境 `production` から埋め込みます。値を変えたら、次の更新で
  替わります（作り直さなくてよい）。すぐに替えたいときは、Deploy to AWS を手で、`target` を `web` にして動かします
  （今の main を出し直し、その更新も出し直す）
- Deploy to AWS で前のコミットに戻したとき（`rollback_to`）は、そのコミットのアプリの中身を出し直します（更新の仕組みを
  入れる前のコミットに戻したときは出さない）。戻した先の `version` が今のアプリと違うときは、更新は届きません
- 更新は、アプリを開いたときに取りに行き、次に開いたときに切り替わります（一度アプリを終了させてから開く）。設定の画面の
  いちばん下に、動いている版と更新の日時が出ます（例：「バージョン 0.1.0（2026/12/06 10:15 の更新）」。ビルドに入っている
  中身のままなら「バージョン 0.1.0」）
- 更新で出した JavaScript のエラーは、Sentry で元のソースの場所が出ません（更新のソースマップは、まだ送っていない）
- EAS は無料のプランでも使えますが、ビルドの回数などに上限があります（上限と料金は Expo のサイトで確かめる）

**オーナーの準備（1回だけ）**

1. EAS のプロジェクトを作る（プッシュ通知の 1. と同じもの。もう作ってあれば、それを使う）。手元で次を動かし、
   「Would you like to create a project for @<アカウント>/sakini?」に yes と答えると、slug が `sakini` のプロジェクトができる
   （slug が `app.json` と違うと、EAS の CLI が止まる）。「Project successfully linked (ID: …)」の ID（UUID の形）を控える。
   このとき `app.json` に `extra.eas.projectId` が書き足されるので、元に戻す（ID はリポジトリに入れず、環境変数で渡す）

   ```bash
   cd apps/mobile
   npx eas-cli@28.1.1 login
   npx eas-cli@28.1.1 init
   git checkout -- app.json
   ```

2. Expo のアクセストークンを作り（作り方は Expo の案内 https://docs.expo.dev/accounts/programmatic-access/ ）、GitHub の
   リポジトリの Settings → Secrets and variables → Actions → **Secrets** に `EXPO_TOKEN` で入れる。個人のアカウントの
   トークンより、ロボットのユーザーのトークンにする。漏れたときは、Expo のサイトで消して作り直す
3. GitHub の変数（3.6）に `EAS_PROJECT_ID`（1. の ID）を入れる
4. EAS の環境変数（プロジェクトの範囲、環境 `production`）に次を入れる。Expo のサイトのプロジェクトの環境変数の画面か、
   `npx eas-cli@28.1.1 env:set production --name <名前> --value <値> --visibility plaintext --non-interactive` で入れる
   （同じ名前があれば値を書き換える。`env:create` はこの版では古い書き方）。見える範囲
   （visibility）は「Plain text」にする（「Secret」にした値は、GitHub で更新を作るときに読めない）

   | 名前                                   | 値                                                                |
   | -------------------------------------- | ----------------------------------------------------------------- |
   | `EXPO_PUBLIC_SUPABASE_URL`             | `https://<プロジェクトの ref>.supabase.co`                        |
   | `EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | Supabase の publishable キー                                      |
   | `EXPO_PUBLIC_WEB_URL`                  | `https://<本番のドメイン>`                                        |
   | `EXPO_PUBLIC_CAPTCHA_ENABLED`          | Turnstile を有効にするときに `true`（2. の CAPTCHA）              |
   | `EXPO_PUBLIC_AUTH_GOOGLE_ENABLED`      | Google ログインを有効にするときに `true`（2. の Google ログイン） |
   | `EXPO_PUBLIC_AUTH_LINE_ENABLED`        | LINE ログインを有効にするときに `true`（2. の LINE ログイン）     |
   | `EXPO_PUBLIC_AUTH_X_ENABLED`           | X ログインを有効にするときに `true`（2. の X ログイン）           |
   | `EXPO_PUBLIC_AUTH_FACEBOOK_ENABLED`    | Facebook ログインを使うときに `true`（2. の Facebook ログイン）   |
   | `EXPO_PUBLIC_AUTH_APPLE_ENABLED`       | Apple でサインインを使うときに `true`（2. の Apple でサインイン） |
   | `EXPO_PUBLIC_SENTRY_DSN`               | アプリの Sentry の DSN（5.。使わないなら入れない）                |
   | `EAS_PROJECT_ID`                       | 1. の ID（GitHub の変数と同じ値）                                 |
   | `SAKINI_ANDROID_PACKAGE`               | パッケージ名（例：`jp.example.sakini`。一度公開したら変えない）   |
   | `SENTRY_DISABLE_AUTO_UPLOAD`           | `true`（ビルドでソースマップを送るまで。5. の 4.）                |
   - `EAS_PROJECT_ID` は、GitHub と EAS の両方に入れる（ビルドは EAS の値だけで作る）。EAS にないと、ビルドが
     「EAS の環境（production）に EAS_PROJECT_ID がありません」で止まる
   - GitHub のワークフローは、更新とビルドの前に、アプリが読む値とパッケージ名がそろっているかを確かめ
     （`apps/mobile/scripts/check-eas-env.js`）、足りなければ名前を挙げて止まる（値は表示しない）
   - Firebase の計測（3.13）を使うときは、ファイルの種類の `GOOGLE_SERVICES_JSON` を足す

5. Actions → **EAS Build** → Run workflow（ブランチは main、作るものは `preview`）。main の先頭のコミットの CI が通ってから
   動かす（通っていなければ止まる）。ビルドは EAS で動き、実行の Summary に出るビルドのページで出来上がりを見る
6. 出来上がったら、端末（Android）でビルドのページを開き、APK を入れる（提供元の分からないアプリを入れる許可を求められたら
   許可する）。ログインして動くことと、設定の画面のいちばん下が「バージョン 0.1.0」であることを確かめる
7. GitHub の変数 `EAS_UPDATE` を `true` にする
8. 次に main に入ったコミットで確かめる：Deploy to AWS の実行で、画面の入れ替えのあとにジョブ「アプリの更新」が成功し、
   Summary に更新のグループが出る（「version … のアプリがまだありません」と出たら、5. のビルドが終わっているかを見る）。
   端末でアプリを終了させてから開き、もう一度終了させてから開くと、設定の画面のいちばん下に更新の日時が出る

**ネイティブの部分を変えたとき**

ネイティブのモジュールを足す・版を上げる、`app.json` のネイティブの設定（権限・プラグイン・アイコンなど）を変える、と
CI（「アプリ（Expo）の iOS・Android のバンドルを作る」の中の `native:check`）が止まります。前の version のビルドに合わない
JavaScript が届くと、アプリが落ちることがあるためです。

1. `app.json` の `version` を上げる（例：`0.1.0` → `0.2.0`）
2. `pnpm --filter @sakini/mobile native:record` で、記録（`apps/mobile/native-fingerprint.json`）を書き直す
3. 同じ PR に入れてマージする（そのコミットからの更新は、新しい version のビルドにだけ届く）
4. 画面のデプロイが済んだら、EAS Build でアプリを作り直して入れ直す（前の version のアプリは、古い中身のまま残る）

- Dependabot の PR がネイティブのモジュールの版を上げたときも止まります。その PR に、同じ手順の version と記録の直しを足します
- pnpm のパッチ（`patchedDependencies`）でネイティブのモジュールの中身を直したときは、この見張りでは気づけません
  （モジュールは版で見ている）。そのときも version を上げます

**Google Play の内部テスト（課金を試すとき）**

課金（4.1）は、Google Play から入れたアプリで試します。

1. EAS Build で `production`（AAB）を作る。Google Play に載せる番号（`versionCode`）は、EAS がビルドのたびに1つ上げる
2. AAB をビルドのページから落とし、Play Console の内部テストに手で載せる（EAS Submit で載せる仕組みは、まだ作っていない）。
   テスターに自分の Google アカウントを入れ、内部テストの案内から入れる（項目の名前は Play Console の画面で確かめる）

- 端末に直接入れたアプリ（`preview`）と、Google Play から入れたアプリは署名が違うので、上書きして入れ替えられません。先に消してから入れます
- アプリで開くリンク（7. の「アプリで開くリンク」）を、端末に直接入れたアプリで確かめるときは、EAS の Android の鍵（Google Play
  ではアップロード鍵になる）の SHA-256 も `android_app_cert_sha256` にカンマで足す。`npx eas-cli@28.1.1 credentials --platform android`
  の「SHA256 Fingerprint」で見られる

**アプリだけを前に戻す**

画面はそのままで、アプリの更新だけを戻すときは、手元で次を動かします（1. のログインのあと）。更新のグループの ID は、
Deploy to AWS の Summary か、Expo のサイトのプロジェクトの更新の一覧で見ます。

```bash
cd apps/mobile
export EAS_PROJECT_ID=<プロジェクトの ID>
# 前の更新を、もう一度出す
npx eas-cli@28.1.1 update:republish --group <グループの ID> --destination-channel production \
  --platform android --message "戻す：<理由>"
# ビルドに入っている中身に戻す
npx eas-cli@28.1.1 update:roll-back-to-embedded --channel production --runtime-version <version> \
  --platform android --message "戻す：<理由>"
```

- 次に main に入ったコミットの更新で、また新しい中身になります。それまでに直せないときは、`EAS_UPDATE` を `false` にします
- 画面も一緒に戻すときは、3.7 の「戻す」を使います（アプリの更新も、戻したコミットの中身で出し直す）
- やめるときは、GitHub の変数 `EAS_UPDATE` を `false` にします（入れたアプリは、最後に届いた更新のまま動く）

## 4. Stripe（有料会員の決済）

女性以外のマッチング後のメッセージは、有料会員です。プランは月額と3・6・12か月（設計判断 131）で、決済は Stripe で受けます。
キーが未設定のあいだは、申し込みのボタンを押すと「準備中」と表示されます。

**最初に、Stripe の事前の承認を受ける（制限付き業種。設計判断 137）**

Stripe は、オンラインのデート・マッチングを「制限付き業種」にしていて、Stripe が書面で事前に承認しない限り使えません
（[Prohibited and Restricted Businesses](https://stripe.com/legal/restricted-businesses) と
[Stripe Services Agreement](https://stripe.com/legal/ssa)。承認なしで使うと、アカウントの閉鎖や入金の保留のおそれがあります）。
性的な目的の出会いは、アダルトとして禁止です。出会い系サイトとして申し込み、「アダルト系は不可」と断られた例もあります。
β版は全員無料なので、正式公開までに、次の順で承認を受けます。

1. 会社の設立と、インターネット異性紹介事業の届出の受理を済ませる（受理番号を控える。`docs/filings.md`）
2. Stripe のアカウントを会社で作り、事業の種類を偽らずに、デート・マッチングとして申し込む。サポートに事前の承認を書面で求め、次を示す
   - 事業の中身：あなたのAIどうしが先に話し、お互いに「いいね」したら本人どうしでメッセージする。性的な目的のサービスではない
   - 18歳未満は使えないこと：書類と自撮りで年齢を確かめ、運営が目で見る。年齢確認が済むまで、お相手の紹介とメッセージは使えない
   - 見回りと通報：通報・ブロック、運営の非表示、不適切な内容の検出、メッセージの詐欺対策
   - 届出の受理番号、特定商取引法に基づく表記、利用規約、プライバシーポリシー、料金と解約・返金の決まり（最終確認画面）
3. 承認のメール（書面）を保存してから、下の「承認を受けたあとの設定」に進む。それまで本番のキーは入れない（Web の申し込みは「準備中」のまま）
4. 断られたときは、予備の決済代行（Notion「（予備）届出済みのマッチングを扱う国内の決済代行を調べ、見積もりを取る」）に切り替えるか、
   Google Play の課金（4.1）だけで始める。Google Play の課金は、Stripe と関係なく使える

**承認を受けたあとの設定**

1. Stripe のダッシュボードで商品「Sakini 有料会員」と Price を作り、Price の ID を `terraform.tfvars` の `stripe_price_id` に入れて `terraform apply` する。Price は **2,980円・日本円・毎月の定期**、税の扱いは「税込み」か未指定にする（画面の「月額 2,980円（税込）」と違うと、申し込みを止めてログに `the Stripe price … does not match` と出す）
   - 3・6・12か月のプラン（設計判断 131）は、同じ商品に Price を3つ足し、ID を `stripe_price_id_3_months`・`stripe_price_id_6_months`・`stripe_price_id_12_months` に入れる。Price は **8,040円・3か月ごと**、**14,280円・6か月ごと**、**23,760円・毎年（12か月ごとでもよい）**の定期で、日本円・税込みか未指定にする（期間か額が違うと、そのプランの申し込みを止めて同じログを出す）
   - ID を入れていないプランは、最終確認画面に出しません。正式公開までに4つとも入れます
   - 料金を変えるときは、`@sakini/shared` の `MEMBERSHIP_PLANS` を直し、`pnpm --filter @sakini/shared export:membership-plans` で
     ワーカーのメール（更新の前のお知らせ）の額の `apps/worker/src/sakini_worker/membership_plans.json` も更新する（ずれていると CI のテストが止める）
2. シークレットキーを Secrets Manager の `sakini/production/stripe-secret-key` に入れる（3.4 の方法。開発とテストではテストモードのキー）
3. Webhook の送り先に `https://<本番のドメイン>/api/billing/webhook` を登録し、次のイベントを選ぶ。署名シークレットを Secrets Manager の `sakini/production/stripe-webhook-secret` に入れる。入れたら画面のタスクを入れ替える（3.7）
   - `checkout.session.completed`
   - `customer.subscription.created`、`customer.subscription.updated`、`customer.subscription.deleted`
   - `customer.subscription.paused`、`customer.subscription.resumed`
4. カスタマーポータルの設定で、支払い方法の変更と、期間の終わりでの解約を許可する。プランの変更（別の Price への切り替え）は許可しない（期間を変えるときは、今の期間が終わってから申し込み直す。設計判断 132）
5. 手元で試すときは、Stripe CLI で `stripe listen --forward-to localhost:3000/api/billing/webhook` を動かし、表示された署名シークレットを `.env.local` に入れる

申し込みは、最終確認画面（`/membership/confirm`。特定商取引法 第12条の6。設計判断 110）で内容を見せてから、Stripe の支払いの画面へ移ります。
支払いの画面の確定のボタンのそばにも、自動で更新することと解約の方法を出します（Checkout の `custom_text`。Stripe 側の設定は要りません）。
最終確認画面と特定商取引法に基づく表記の文は、`@sakini/shared` の `membershipTermItems`・`membershipSalesTerms` にまとめてあり、弁護士の確認（Notion #19・#32）で直します。
最終確認画面では、プランを選ぶと（URL の `?plan=12` など）、そのプランの期間・総額・更新の間隔・返金の決まりに切り替わります。

有料会員の状態は Webhook を受けたサーバーだけが `subscriptions` に書きます（プランの期間は、Price の間隔から `plan_months` に書く）。画面の金額は `@sakini/shared` の `MEMBERSHIP_PLANS`（月額は `MEMBERSHIP_MONTHLY_YEN` の2,980円）から出します。料金を変えるときは、新しい Price を作って `STRIPE_PRICE_ID` などを差し替え、同時にこの定数も変えます（既存の会員の価格は Stripe で別に移行します）。
退会すると定期購読は直ちに解約されます。
友だち紹介の「1か月無料」は、有料会員中の人には Stripe の顧客の残高（次の請求から差し引く値引き）として入り、まだ有料会員でない人には申し込み時の無料期間（30日×特典の数）になります。Stripe 側で追加の設定はいりません。

### 4.1 Google Play の課金（アプリの有料会員。設計判断 106）

アプリ（Android）の有料会員は、Google Play の定期購入で受けます。次の準備が済むまでは、アプリの申し込みは「準備中」です
（Terraform の `google_play_enabled` が false のあいだは、画面に鍵も商品の ID も渡さない）。

1. **オーナー**：Play Console でアプリの定期購入の商品を作る。商品の ID は `sakini_membership`（変えるなら Terraform の
   `google_play_product_id` も同じにする）。自動更新の基本プランを4つ作って有効にする（設計判断 131）。基本プランの ID は
   有効にした後に変えられないので、次のとおりにする（`@sakini/shared` の `GOOGLE_PLAY_BASE_PLAN_IDS` と DB の
   `google_play_plan_months()` が、この ID で期間を見分ける。違う ID の購入は、有料会員にはなるが期間が分からない）

   | 基本プランの ID | 請求対象期間 | 税込みの価格 |
   | --------------- | ------------ | ------------ |
   | `1-month`       | 毎月         | 2,980円      |
   | `3-months`      | 3 か月ごと   | 8,040円      |
   | `6-months`      | 6 か月ごと   | 14,280円     |
   | `12-months`     | 毎年         | 23,760円     |

   Play Console は、入れた税抜きの価格に税を足して表示するので、税込みでこの額になるように入れ、表示された額を確かめる。
   アプリは、料金（税込み）・請求の間隔・通貨（日本円）がこの表と同じ基本プランだけを、最終確認で選べるように出す
   （どれかが違う基本プランは出さない。月額の基本プランの額がずれていると、アプリでは月額を申し込めない）

2. **オーナー**：Google Cloud のプロジェクトで「Google Play Android Developer API」を有効にし、サービスアカウントを作って
   鍵（JSON）を作る。Play Console の「ユーザーと権限」にサービスアカウントのメールアドレスを招待し、このアプリに権限を付ける。
   Google の案内では、課金の機能には「財務データの表示（View financial data）」の権限が要る。購入の承認・退会のときの
   支払いの停止・更新日の延期にも使うので、注文と定期購入を管理する権限も付ける（権限の名前は Play Console の画面で確かめる）
3. 鍵（JSON）を Secrets Manager の `sakini/production/google-play-service-account` に入れる（3.4 の方法）。鍵はリポジトリや
   チャットに貼らない。漏れたときは Google Cloud で鍵を消して作り直す
4. マイグレーション `20261125200000_google_play_billing.sql` を適用してから、`terraform.tfvars` で `google_play_enabled = true`
   （パッケージ名は App Links と同じ `android_app_package`）にして `terraform apply` し、画面のタスクを入れ替える（3.7）
5. **オーナー**：Google Play の通知（Real-time developer notifications）を受ける。Google の案内（Play の課金の準備のページ）
   のとおり、Google Cloud のプロジェクトで Cloud Pub/Sub の API を有効にして、トピックを作る。トピックに
   `google-play-developer-notifications@system.gserviceaccount.com` を「Pub/Sub パブリッシャー（Pub/Sub Publisher）」の役割で
   加える。トピックに**取り出し（pull）型**のサブスクリプションを作り、2. のサービスアカウントに、そこからメッセージを
   取り出す権限（サブスクライバーの役割。名前は Google Cloud の画面で確かめる）を付ける。Play Console の
   「収益化のセットアップ」の「リアルタイム デベロッパー通知」を有効にし、トピック名（`projects/<プロジェクト>/topics/<名前>`）を
   入れて「テスト メッセージを送信」する
6. サブスクリプション名（`projects/<プロジェクト>/subscriptions/<名前>`）を `terraform.tfvars` の
   `google_play_pubsub_subscription` に入れて `terraform apply` する。ワーカーが10分ごとに通知を取りに行く
   （`python -m sakini_worker.google_play`。`google_play_sync_schedule`）。テストの通知は、ログに
   `received a test notification from Google Play` と出る
7. Play Console のライセンス テスターで、テスト用の購入を確かめる（購入の記録の `test_purchase` が true になる）。
   アプリの申し込みは expo-iap（ネイティブのモジュール）を使うので、Expo Go ではなく EAS Build で作ったアプリで試す
   （Play Console の内部テストのトラックに上げる）。パッケージ名はサーバーの `android_app_package` と同じにする

アプリで購入すると、アプリが購入トークンを `POST /api/billing/google-play/purchases` に送り、サーバーが Google Play で確かめて
有料会員にし、購入を承認します（3日以内に承認しないと Google Play が返金して取り消す）。Web で有料会員中の人の購入は承認しない
ので、自動で返金されます。Google Play で申し込んだ人の解約とお支払いの変更は Google Play の画面で行い、退会では次の支払いを
止めます（月額は返金しない。3・6・12か月のプランの期間の途中の退会は、請求により返金する。4.2）。更新・解約・返金などは、ワーカーが Google Play の通知を取りに行き、Google Play で確かめてから
書きます（書けなかった通知は Pub/Sub に残り、次の回にもう一度読む）。通知が届かなかったときのため、期限が近い・過ぎた
有料会員と、承認がまだの購入（3日以内）も、毎回確かめ直します。友だち紹介の「1か月無料」は、Google Play で有料会員中
（自動更新あり）の人には、ワーカーが次の請求日を30日遅らせて渡します（`purchases.subscriptionsv2.defer`）。
まだ有料会員でない人の特典は、申し込んだ後の回で使います（初月はお支払いが要る点が Web と違う）。

### 4.2 3・6・12か月のプランを途中で退会した人への返金（設計判断 132・133）

3・6・12か月のプランの期間の途中で退会した人から、お問い合わせで返金の請求があったら、運営が次の額を返金します
（規約 第6条、特定商取引法に基づく表記、最終確認画面と同じ決まり。計算は `@sakini/shared` の `membershipRefundBreakdown`）。

- 返金額 ＝ 払った額 − 2,980円 × 使った月数 − 事務手数料 1,000円（0円以下なら返金しない。月額のプランは返金しない）
- 使った月数は、今の期間の始め（前の更新日）から退会した日の終わりまでを数え、1か月に満たない日は1か月と数える
- 払った額は、Stripe か Google Play の注文で確かめる（友だち紹介の値引きがあれば、実際に払った額）
- 退会の確認の画面には、その日に退会したときの目安（値引きのない額で計算）を出している。返金する額は、確かめた払った額と
  退会した日で出し直す

1. 請求した人を、メールアドレスで Stripe の顧客か、Play Console の「Google Play アプリの注文管理」で探す（注文はメールアドレスで
   検索できる）。退会した後でも、決済の記録は Stripe と Google Play に残る
2. 退会した日を確かめる。Stripe は、その定期購読の解約の日（退会のときに、すぐ解約している）。Google Play は、退会のときに
   定期購入を解約して次の支払いを止めているので、注文の状態と本人の請求の内容で確かめる
3. 運営の画面の「返金の計算」（`/admin/refunds`）に、プラン・払った額・次の更新日（今の期間の終わり）・退会した日を入れて、
   返金額を出す（画面は計算だけで、DB も決済も読まない）
4. Stripe で申し込んだ人は、ダッシュボードのその支払いで「返金」を選び、返金額を入れる（一部の返金ができる）
5. Google Play で申し込んだ人は、Play Console の注文で「払い戻し」を選び、「部分的な払い戻し」をオンにして、払い戻し率か課税前の額を
   入れる。表示される課税後の額が返金額になるように入れ、理由を選んで送る（Google の案内では、払い戻し率はサービス手数料にも
   同じ割合で当てられる）
6. 返金した額と日を、お問い合わせへの返信で本人に知らせる

## 5. Sentry（エラー監視）

DSN を入れたときだけ送ります（入れなければ何も送りません）。個人情報は送らない設定にしてあります（`docs/architecture.md` の51・93）。

いまの置き場（2026-12-18 に作り直した）：組織 `individual-wau`（米国のリージョン）のチーム `individual` に、`sakini-web`（Next.js）・
`sakini-worker`（Python）・`sakini-app`（React Native）を置く。DSN は、プロジェクトの設定の「Client Keys」で見る（リポジトリには
書かない）。どのプロジェクトにも、作ったときに付く通知の決まり「Send a notification for high priority issues」がある。
前の組織（DSN の `o4512497729011712`）は、この作業の環境の Sentry のコネクタから見えないので使わない（オーナーが見つけたら、
消すかを決める）

1. Sentry で、Web（Next.js）・ワーカー（Python）・アプリ（React Native）のプロジェクトを作り、それぞれの DSN を控える
2. 画面：GitHub の変数 `NEXT_PUBLIC_SENTRY_DSN` に入れてデプロイし直す（`NEXT_PUBLIC_SENTRY_ENVIRONMENT` はワークフローが `production` にする）。
   画面のイメージはコミットごとに一度だけ作るので、変数を変えたあとは新しいコミットの CI が通ってから出す（3.7）
3. ワーカー（内部API と日次バッチの両方）：`terraform.tfvars` の `worker_sentry_dsn` に入れて `terraform apply`。
   タスク定義（worker・batch、使っていれば backup・age_check）が作り直され、そのあとに始まるタスクから新しい DSN で送る
   （動いているバッチは、前の版のまま最後まで動く。AWS の資料「DeregisterTaskDefinition」）。
   日次バッチの時刻を変えたときは、`batch_schedule`（EventBridge Scheduler）と `batch_cron`（Sentry Crons の見張り。日本時間の crontab）を同じ時刻にする
4. アプリ（設計判断 93）：公開用のビルドの環境変数に、次を入れる（EAS の環境 `production`。3.15）
   - `EXPO_PUBLIC_SENTRY_DSN`：アプリの DSN（アプリに埋め込まれる。DSN は公開してよい値）。入れなければ送らない。
     `EXPO_PUBLIC_SENTRY_ENVIRONMENT` を入れなければ、公開用のビルドは `production`
   - エラーの場所を元のソースで見るため、ビルドでソースマップを送る：`SENTRY_AUTH_TOKEN`（秘密。見える範囲を「Secret」にして入れ、
     リポジトリや `app.json` には書かない）・`SENTRY_ORG`（`individual-wau`）・`SENTRY_PROJECT`（`sakini-app`）。トークンは組織の
     トークン（Organization Token。`https://sentry.io/orgredirect/organizations/individual-wau/settings/auth-tokens/` で作る）。
     トークンがないとビルドが送るところで止まるので、まだ送らないときは `SENTRY_DISABLE_AUTO_UPLOAD=true` を入れる。
     マージごとの更新（EAS Update）のソースマップは、まだ送らない
   - DSN を替えるときは `npx eas-cli@28.1.1 env:set production --name EXPO_PUBLIC_SENTRY_DSN --value <DSN> --visibility plaintext --non-interactive`。
     替えたあとに出す更新（EAS Update。マージごとに出る）から新しい DSN になる（更新は、出すときの EAS の値で作る）
   - Google Play Console のデータ セーフティで、アプリのエラーの情報を集めることを申告する
     （データの種類「App info and performance」の「Crash logs」と「Diagnostics」。目的と共有の扱いは Play Console の案内に沿って選ぶ）
5. 日次バッチ（Crons の `sakini-daily-matching`。1時）と毎晩のバックアップ（`sakini-nightly-backup`。4時）の見張りは、
   最初の実行で自動で作られる。始まらない・決めた時間（日次バッチは4時間・バックアップは1時間）で終わらない・失敗したときに通知される。
   無料で動く Crons の見張りは、どのプランでも1つだけで、2つ目からは有料のプランの従量の予算が要る（Sentry の資料
   「Manage Your Cron and Uptime Monitors」）。無料のプランのうちは、日次バッチの見張りが動いていることを確かめる
   （バックアップの失敗は、運営へのメール「定期のタスクの失敗」でも届く。10.1）。
   見張りは、できたときに残りの枠で動かせるかが決まるので、無料の1つは先にできた見張りが使う。組織を替えるときは、
   ワーカーの DSN を日次バッチの1時より前に替える（1時から4時の間に替えると、4時のバックアップの見張りが先にできる）。
   バックアップの見張りが先に枠を取ったときは、Sentry の Alerts の画面（Alert Type で Cron に絞る）でバックアップの見張りを止め、
   日次バッチの見張りを動かし直す（同じ請求の期間なら、止めた見張りの枠を使い回せる。同じ資料）
6. 通知の設定で、新しいエラーと Crons の失敗をメールで受け取るようにする
7. 死活監視：`https://<本番のドメイン>/api/health` を、Sentry の稼働監視（無料で動くのは1つ）や Route 53 のヘルスチェックなどで定期的に呼ぶ。
   ワーカーの `/healthz` は外から届かないので、ECS のコンテナの見張り（タスク定義の healthCheck）で見る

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

1. ログイン：メールのリンク（開いた画面のボタンを押す）と8桁のコードの両方で入れる
2. 年齢確認：書類と、指定のポーズの自撮り（顔認証）を申請 → 管理画面で書類と自撮りを見比べて承認 → 承認メールが届き、書類と自撮りの画像が消えている
   - 運営者は、初めて管理画面を開いたときに認証アプリを登録し、6桁のコードで入れる
   - 写真を承認すると、位置情報（EXIF）が消えている
3. あなたのAIの確認：サンプル会話が Claude で生成される（「仮の会話エンジン」の表示が出ない）
4. 日次バッチ：テスト用の2人を用意し、3.8 の `aws ecs run-task` で動かすと AIマッチングのメールが届く。管理画面の「バッチと費用」に会話とトークン数が出る
5. AIマッチング（お相手の紹介）→ 双方「いいね」→ 本マッチング → 女性が最初のメッセージ → 男性には有料会員の案内が出る
6. 男性がテストモードで有料会員になる → Webhook で有料会員になり、メッセージを読める・返信できる（相手の画面に即時に届く）
   - 5〜6 は正式公開（料金あり）の段階の動きです。公開前に本番で確かめるときは、管理画面の「サービスの段階」で一時的に「正式公開」にし（**「メールで知らせる」のチェックは外す**）、終わったら元の段階に戻してください
   - 事前登録の間は、日次バッチを動かしても会話は作られません（ログに `service phase is prelaunch`）。4 はβ版にしてから確かめます
7. 通報 → 運営のメール → 管理画面で対応（メッセージを非表示にすると、2人の画面で「このメッセージは運営が非表示にしました」に替わる）。
   種類を「18歳未満かもしれない」にすると、件名に「至急」が付いたメールが届き、通報の一覧の先頭に「至急」で出る。
   お相手のプロフィールの「AI の内容を報告する」から送ると、管理画面の「AIの報告」に出る
8. 退会：データが消え、ログインできなくなる（有料会員は解約される）

### アプリのアイコン（設計判断 172）

- アプリ（iPhone・Android）、起動画面、Web のホーム画面用のアイコンは、最初のもの（ティールの地に白とミントの S と、きらめき。
  `apps/web/public/icons/sakini.svg`）に戻した（設計判断 169 のネオンのアイコンはやめた）。ブラウザのタブのアイコン
  （`apps/web/src/app/icon.svg`）、Web の上部のロゴの横の S、通知のアイコンも同じ形
- Web の PNG と、Google Play の掲載用の `apps/mobile/assets/store-icon.png` は、
  `pnpm --filter @sakini/web exec node scripts/render-icons.mjs` で SVG から作る
- ネオンのアイコンでアプリを作ったりデプロイしたりしていても、次に作るアプリ（EAS Build）と次のデプロイで元に戻る
- **オーナー**：Play Console のストアの掲載情報で、アプリのアイコン（512×512）に `apps/mobile/assets/store-icon.png` を入れる
  （ネオンのアイコンをすでに入れていたら入れ替える。項目の名前は Play Console の画面で確かめる）。Google Play の条件
  （アルファ付きの 32 ビット PNG、1024KB まで、角は丸めない全面の正方形）に合わせて作ってある

### アプリで開くリンク（App Links。設計判断 99）

招待リンク（`/invite/…`）と、メールに載せる画面（`/home`・`/proposals`・`/messages`・`/settings`）を、
アプリが入っていればアプリで開きます。料金プランなど、支払いへ行き着く画面は入れません（設計判断 70）。
アプリの ID が決まるまでは、確認用のファイルは 404 で、リンクはこれまでどおりブラウザで開きます。

1. パッケージ名を決める（一度公開したら変えない。`apps/mobile/README.md`）
2. アプリを作るときに `SAKINI_ANDROID_PACKAGE`（パッケージ名）と `EXPO_PUBLIC_WEB_URL`（本番の https の URL）を入れる
   （EAS の環境 `production`。3.15）。この2つがあるときだけ、アプリがそのドメインのリンクを受け取る（`apps/mobile/app.config.ts`）
3. Play Console の「アプリの完全性」→「アプリの署名」で、アプリの署名の鍵の証明書の SHA-256 を写す
   （端末に直接入れて試すアプリは、アップロード鍵（EAS の Android の鍵。3.15）の SHA-256 もカンマで足す）
4. `terraform.tfvars` に `android_app_package` と `android_app_cert_sha256` を入れて `terraform apply` し、画面をデプロイする。
   `https://<ドメイン>/.well-known/assetlinks.json` が JSON を返すことを確かめる
5. 端末で `adb shell pm get-app-links <パッケージ名>` を実行し、ドメインが `verified` になっていること、
   招待リンクを押すとアプリが開き、登録の同意の画面に招待コードが入っていることを確かめる

iOS の公開は Android の後にする（オーナーの判断）ので、`SAKINI_IOS_BUNDLE_ID` と `apple_app_id`（チーム ID.バンドル ID）を入れたときだけ、
`/.well-known/apple-app-site-association` を返し、アプリにドメインを結び付けます。

### アプリのプッシュ通知（設計判断 102・178）

AIマッチングと未読のメッセージを、メールに加えてアプリの通知でも知らせます（本人は設定の「プッシュ通知」で止められる）。
サーバーは Expo のプッシュ通知サービス（`https://exp.host/--/api/v2/push/send`）へ送るだけで、Google（FCM）の鍵は持ちません。
新着メッセージは、送った直後に画面（Web のサーバー）がすぐ送ります（設計判断 178）。すぐには送れなかった分と、
前の版のアプリから送った分は、10分ごとのメッセージの通知のタスクが、15分読まれなかったときに送ります。
どちらで送っても、同じお相手からは読むまで次を送りません。メールはこれまでどおり15分読まなかったら1回です。
次の準備が済むまでは、アプリもサーバーも何もしません（既定で止めてある）。

1. **オーナー**：Expo のアカウントで EAS のプロジェクトを作り、プロジェクト ID を `EAS_PROJECT_ID` として EAS の環境と
   GitHub の変数に入れる（3.15 の 1.〜4.。アプリの更新にも使う）。`apps/mobile/app.config.ts` が `extra.eas.projectId` に入れ、
   アプリが宛先を作れるようになる
2. **オーナー**：Android で届けるための Google の送信の鍵（Firebase のプロジェクトのサービスアカウントの鍵）を、
   EAS の Android の認証情報に登録する。手順は Expo のプッシュ通知の設定の手順書で確かめる
   （この作業をした環境からは Expo の手順書を読めなかったので、ここには書いていない）
3. マイグレーション `20261203140000_instant_message_push.sql`（すぐの通知の記録と DB 関数）を、「2. Supabase」の手順で
   本番に当てる。**画面をデプロイする前に当てる**（当てる前の画面から呼ぶと、送る API がエラーになる。メッセージは送れる）
4. `terraform.tfvars` に `push_enabled = true` を入れて `terraform apply` し、画面とワーカーをデプロイする
   （日次バッチと、メッセージの通知のタスクと、画面のメッセージを送った直後の通知が送るようになる）
5. Expo のプッシュ通知の安全の設定を強めた（送るときにアクセストークンを要るようにした）ときは、
   `expo_access_token_enabled = true` も入れて `terraform apply` し、秘密 `sakini/production/expo-access-token` に
   Expo のアクセストークンを入れる（3.4 と同じ入れ方。画面と日次バッチ・メッセージの通知のタスクが読む）
6. 端末にアプリを入れてログインし、登録の手続きを済ませてホームを開く。通知の許可を聞かれるので許可し、
   日次バッチの後に「AIマッチングしました」、お相手がメッセージを送った直後に「〇〇さんからメッセージ」が届き、
   開くとその画面へ移ることを確かめる。そのチャットを開いている間に届いた通知は、帯も音も出ない。
   読まないうちにお相手が続けて送っても、2通目の通知は来ない（読んだ後の次のメッセージでまた届く）

本番では、2026-12-05 に 3. を済ませました（画面もデプロイ済み）。1.・2.・4. 以降はまだです。

- 宛先（Expo の push token）は端末の識別子の一つなので、データ セーフティの「Device or other IDs」（7. 不正な複数アカウント
  と同じ項目）に含まれる。目的に「App functionality」を足す。プライバシーポリシーの追記は弁護士の確認へ（#19）
- 通知のアイコンは `apps/mobile/assets/notification-icon.png`（アプリのアイコンの形を白一色にしたもの）

### iPhone への通知（ホーム画面に追加した Web。設計判断 252）

iPhone・iPad でホーム画面に追加した Web に、AIマッチング・メッセージ・お知らせをプッシュ通知で届けます（iOS 16.4 以降）。
Apple のプッシュ通知のサービス（`https://*.push.apple.com`）へ直に送るので、Expo の準備（上の節）や Apple Developer Program の
登録は要りません。署名の鍵を入れるまでは、画面に何も出さず、何も送りません（既定で止めてある）。

**順番が大事です**：鍵の値を入れる前に全部を当てると、画面と日次バッチのタスクが新しく起動できません。先に入れ物だけを作ります。

1. `infra/terraform/app/terraform.tfvars` に `web_push_enabled = true` を書く
2. 鍵の入れ物だけを作る：

   ```bash
   cd infra/terraform/app
   terraform apply -target='aws_secretsmanager_secret.app["vapid_private_key"]'
   ```

3. 鍵を作って、画面に出さずに入れる（P-256 の秘密鍵の32バイトを base64url にしたもの。公開鍵は秘密鍵から計算するので控えなくてよい）：

   ```bash
   node -e 'const e=require("crypto").createECDH("prime256v1");e.generateKeys();process.stdout.write(Buffer.from(e.getPrivateKey("hex").padStart(64,"0"),"hex").toString("base64url"))' \
     | aws secretsmanager put-secret-value --region ap-northeast-1 \
         --secret-id sakini/production/vapid-private-key --secret-string file:///dev/stdin >/dev/null
   ```

4. 値が入ったこと（43文字）を確かめる。値そのものは表示しない：

   ```bash
   aws secretsmanager get-secret-value --region ap-northeast-1 --secret-id sakini/production/vapid-private-key \
     --query SecretString --output text | tr -d '\n' | wc -c
   ```

5. `terraform plan` で、変わるのが画面・日次バッチのタスクの定義と、実行のロールの読める秘密だけであることを確かめてから
   `terraform apply`。その後、画面とワーカーをデプロイする（3.7）
6. iPhone で確かめる：Safari で開いてホーム画面に追加し、そのアイコンから開いてログインする → 設定の「iPhoneに通知を届ける」で
   「通知を受け取る」を押して許可する → 別のアカウントからメッセージを送ると、すぐ届き、押すとそのやり取りが開く

- **鍵は一度入れたら変えない**。変えると、それまでに受け取っていた全員に届かなくなり、もう一度「通知を受け取る」を押してもらうことになる
- 通知の中身は、受け取る iPhone だけが読める形に暗号化して送る（RFC 8291）。メッセージの本文は入れない
- 止めるときは `web_push_enabled = false` にして `terraform apply` し、デプロイする（鍵の入れ物も消える。7日のあいだは戻せる）

### アプリの位置情報（設計判断 118。docs/location.md）

- 使うのは「おおよその位置」（`ACCESS_COARSE_LOCATION`）だけ。`expo-location` は正確な位置（`ACCESS_FINE_LOCATION`）も
  足すので、`app.json` の `android.blockedPermissions` で、正確な位置・バックグラウンドの位置・位置の前面サービスの権限を外している
- バックグラウンドの位置は使わないので、Play Console の「位置情報の権限」の申告（バックグラウンド）は要らない
- **データ セーフティ**：「位置情報」の「おおよその位置」を、収集する（任意。利用者が選べる）・共有しない・目的は「アプリの機能」・
  送信時に暗号化・削除を依頼できる、で申告する。マスに丸めた場所を保存するので「一時的な処理」には当たらない
- アプリの中の説明（設定の「位置情報を使う前に」）を読んで同意したあとに、はじめて端末の許可を求める（目立つ開示と同意）
- 端末で確かめる：設定で位置情報を使い始めると、許可の画面で「おおよその位置」だけを聞かれる（「正確な位置」の選択がない）こと

### Google Play の審査用アカウント（設計判断 76）

Google Play の審査では、ワンタイムコードを通らずに何度でも使えるログイン情報が要ります。
審査用アカウントだけパスワードで入れるようにし、運営が作る架空のお相手1人と、本マッチングまで進んだ状態を用意します。
2人は `review_accounts` に載り、日次バッチ（実在の利用者とは組まない）と公開後に追う指標から外れます。

1. マイグレーション `20261124150000_review_accounts.sql` を適用する
2. 審査用アカウントを作る（**審査に出す前に毎回流す**。審査の人が退会・ブロック・通報を試しても、元の状態に作り直す）

   ```bash
   cd apps/web
   read -rs SUPABASE_SECRET_KEY && export SUPABASE_SECRET_KEY
   read -rs REVIEW_ACCOUNT_PASSWORD && export REVIEW_ACCOUNT_PASSWORD   # 12文字以上。Play Console にだけ書く
   NEXT_PUBLIC_SUPABASE_URL=https://<プロジェクトの ref>.supabase.co REVIEW_ACCOUNT_EMAIL=review@<本番のドメイン> \
     node scripts/review-account.mjs
   ```

   - 審査用アカウントは女性（年齢確認済み）で、正式公開の後も有料会員なしでメッセージまで使えます
   - 架空のお相手は `review+counterpart@<本番のドメイン>`（変えるときは `REVIEW_COUNTERPART_EMAIL`）。ログインはせず、
     写真は人物でないイラスト、自己紹介に「審査のために運営が作った架空の人物」と書いています。2人ともメールの通知は止めます
   - 審査用でない利用者のメールアドレスを渡すと、何も変えずに止まります

3. 管理画面の「サービスの段階」がβ版か正式公開になっていることを確かめる（事前登録の間は、お相手の一覧に出ません）
4. Play Console の「アプリのコンテンツ」→「アプリのアクセス権」で「一部またはすべての機能が制限されている」を選び、
   メールアドレス・パスワードと、次の手順（英語）を書く

   ```text
   1. Open the app. On the first screen, tap "審査用のログイン（Reviewer sign-in）" at the bottom.
   2. Enter the email and password above, then tap "ログインする（Sign in）".
   3. This is an age-verified test account. Tap "お相手を見る" (Matches) to see a demo match,
      "はると 審査用". This profile is fictional and was created by us for app review only.
      It is never shown to real users. Tap it to open the chat and send messages.
   4. In the chat, tap the menu (⋯) and "プロフィールとAIどうしの会話を見る" to see the profile and
      the AI-to-AI conversation. "AI の内容を報告する" reports AI-generated content.
      "通報する" (Report) and "ブロックする" (Block) are at the bottom.
   5. Account deletion: Settings (設定) > 退会.
   ```

5. 本番の Supabase の Authentication で、メールの「Confirm email」が有効になっていることを確かめる。
   公開の API からパスワードで新規登録したとき、メールの確認を飛ばされないようにするため（ふだんの登録は確認コードで、
   パスワードを持つのは審査用アカウントだけです。ほかの利用者のパスワードは、DB のトリガーでも断ります。設計判断 238）

### 挙動テスト用の架空の利用者（設計判断 139）

アプリの挙動を確かめるため、架空の利用者を DB の中で作ります。Supabase の定期実行（pg_cron）が、
日本時間の偶数時の5分（0:05, 2:05, …, 22:05）に1人ずつ、100人まで作り、そこで止まります（はじめは84人（1日12人・1週間）で、
2026-12-06 に、評価（設計判断 218）の前に100人へ上げました。`20261206120000_test_agents_limit_100.sql`）。
LLM を使わないので、作る費用はかかりません。

- メールは `success+sakini-test-agent-001@simulator.amazonses.com` のような Amazon SES のテスト用の宛先です。
  届かず、バウンスの率にも数えません。通知のメールとプッシュ通知も止めてあります
- `review_accounts` に counterpart として載るので、本物の利用者の日次バッチ・さがす・人数の表示・指標から外れます
- 性別・希望の性別・年齢・お相手の年齢の幅・地域だけ現実に近づけ、性格・趣味・価値観・話し方などは質問票から
  ランダムに選びます。人物像は型どおりの人物像の生成（template）と同じ形で、生成元は `test-seed` です

**始め方**：マイグレーション `20261127220000_test_agents.sql` を、「2. Supabase」のマイグレーションの手順
（`supabase db push --remote`）で本番に当てます。**当てた時から定期実行が始まります**（次の偶数時の5分に1人目）。
当てたあと、SQL エディタで次を確かめます。

```sql
-- 定期実行が1つあり、postgres で動くこと（schedule は UTC。日本時間の偶数時の5分）
select jobname, schedule, command, username, active from cron.job where jobname = 'sakini-test-agents';
-- 作られた人数と、定期実行の結果
select count(*) from auth.users where email like 'success+sakini-test-agent-%@simulator.amazonses.com';
select status, return_message, start_time from cron.job_run_details
where jobid = (select jobid from cron.job where jobname = 'sakini-test-agents')
order by start_time desc limit 5;
```

すぐに1人ほしいときは、SQL エディタで `select public.create_test_agent();` を流します（100人に達していれば何もしません）。
関数は利用者からも API の service role からも呼べず、SQL エディタ（postgres）と定期実行からだけ動きます。

**止め方・後片付け**：SQL エディタで次を流します。架空の利用者を全員消し（会話・提案・マッチ・メッセージなども
on delete cascade で消える）、作成と入れ替え（設計判断 227。下の「架空の利用者の入れ替え」）の定期実行も外します。
戻り値は消した人数です。何度流しても大丈夫です。

```sql
select public.cleanup_test_agents();
```

- **事前登録の告知の前に、必ず流します**。流したあと、上の人数の確かめが 0 になり、`cron.job` に
  `sakini-test-agents` と `sakini-test-agents-retire` がないことを確かめます（毎晩の数の記録の
  `sakini-talk-night-stats` は残ります。下の「毎晩の数の記録」）
- 消さずに作るのだけを止めたいときは、`select cron.unschedule('sakini-test-agents');` を流します
  （そのままだと入れ替えで人数が減っていくので、入れ替えも止めるときは `select cron.unschedule('sakini-test-agents-retire');`）
- 定期実行の記録（`cron.job_run_details`）は自動では消えません。要らなければ
  `delete from cron.job_run_details where command in ('select public.create_test_agent()', 'select public.retire_test_agents()');`
  で消します
- 運営が架空の利用者に操作した記録（`moderation_actions`・`operator_audit_log`）は、対象者の列が空になって残ります
- 質問票の定義を変えたら、マイグレーションの中の定義（`private.test_agent_definitions()`）と合わなくなり、
  `packages/shared/test/test-agents.test.ts` が失敗します。架空の利用者がもう要らなければ、関数と定義を消す
  マイグレーションを足し、まだ使うなら、新しいマイグレーションで定義を作り直します（当てたマイグレーションは書き換えない）
- ローカルの DB（`pnpm db:start`）でも、マイグレーションを当てると同じ定期実行が始まります。要らなければ
  `select public.cleanup_test_agents();` を流します

### 事前登録の間の挙動テスト（設計判断 141）

事前登録の間に、架空の利用者とテスト用アカウントのあいだだけで、毎晩1時の AIマッチングと、そのあと3晩の AI どうしの会話を
本番と同じ仕組みで動かします（設計判断 197）。
本物の事前登録の人には何もしません（テストの対象とも組みません）。

**始め方**

1. マイグレーション `20261128100000_test_matching.sql` を、「2. Supabase」の手順（`supabase db push --remote`）で本番に当て、
   そのあと「Deploy to AWS」で Web とワーカーを出します（マイグレーションが先）
2. テスト用アカウントを作ります：オーナーが**別のメールアドレス**で、アプリか Web から登録し、質問票・あなたのAI・年齢確認まで進めます。
   年齢確認は、運営の画面「年齢確認」で自分で承認します。別名のメールアドレス（`+` を付けたもの・Gmail の「.」の位置を
   変えたもの）で作るときは、一度ログインしてアカウントができたら、先に 3. でテスト用アカウントにしてから登録を進めます
   （そうしないと「すでに登録されています」で止まります。設計判断 185）
3. 運営の画面「挙動テスト」（`/admin/test-matching`）で、そのメールアドレスを入れて「テスト用アカウントにする」を押します
4. 同じ画面で「挙動テストを始める」を押します。次の1時のバッチから、架空の利用者どうしと、架空の利用者×テスト用アカウントで
   AIマッチングを作り、AI どうしが3晩話します。たとえば12月6日の昼に始めると、7日の1時に1晩目の発言を作り、7日の6時から
   翌1時のあいだに少しずつ見えます。いいねは2晩目の発言が見え始める8日の6時から、最後の晩は9日の1時に作り、最後の発言が
   見えたら「AIの感想」が出ます。架空の利用者は、いいねを受け付け始めた AIマッチングに、次のバッチ（3晩目の1時。その晩の
   会話の前）で自動で返事をします（「いいね」約6割・「見送る」約4割。2人とも「いいね」なら本マッチングになり、3晩目は話しません）

**見るところ**

- 運営の画面「挙動テスト」：入り切り、架空の利用者の人数、テスト用アカウント、テストの結果（会話・AIマッチング・本マッチングの数）
- 「バッチと費用」：会話の中身と Claude の費用。「AIの様子」：AI の話し方と判定の点数
- テスト用アカウント：本番と同じく、AIマッチングの始まり（最初の発言が見えたとき）と会話の終わりのお知らせ（メール・アプリの通知）、
  会話の途中のアプリの通知（19時より後に1日1通まで）が届きます。2晩目の6時から「いいね」で本マッチングまで進めます
  （「見送る」はいつでも）。お知らせは10分ごとのタスクが送るので、発言が見えてから最大10分ほど遅れます。
  架空の利用者はメッセージに返信しません
- 毎晩の処理の記録（CloudWatch Logs）には `test_only: true` と、自動の返事の数（`test_agent_likes`・`test_agent_passes`・`test_agent_matches`）が出ます

**決まりと費用**

- 事前登録の間だけ動きます。β版・正式公開に切り替えると、オンのままでも本物の利用者だけで動きます
- テスト用アカウントは、本物の利用者の人数・指標・β版の達成度から外れます。7日間開かないと、本番と同じく対象から外れます
- 挙動テストの晩は、さがすを動かしません（あなたのAIの作り直し（夜の分）は、事前登録の間も挙動テストの晩も、毎晩動きます。
  設計判断 153）
- Claude の費用は、前の流れ（1回で12発言）で会話1回 約1〜3円でした。数晩の会話は1組で18発言と毎晩の安全の確かめ（3回）に
  なり、評価で測ると、最後まで話した組で1組あたり前の流れの約1.8倍でした（評価 v14。本番の数は「バッチと費用」で確かめる）。
  同じ2人は1回しか組まないので、条件が合う組を話し終えると増えなくなります（そのため、古い架空の利用者を入れ替えます。
  設計判断 227。下の「架空の利用者の入れ替え」）。2026-12-06 の本番では、架空の利用者100人で
  条件が合う組は427組（居住地では外さない。設計判断 146）で、そのうち245組が話し始めていました（話し終えた187組・途中の58組）。
  話し終えた架空どうしの組の Claude の費用は、1組あたり平均 約 $0.003 でした（まだ話していない約180組で約 $0.6 の見込み。
  発言の考える量を上げる前の数字で、high の今は1組 約 $0.007。下の「架空の利用者の入れ替え」）

**止め方・後片付け**：一時的に止めるときは「挙動テストを止める」を押します。終えるときは、**事前登録の告知の前に**、
SQL エディタで `select public.cleanup_test_agents();` を流します（架空の利用者を全員消し、作成と入れ替えの定期実行を外し、挙動テストもオフにします）。
テスト用アカウントは、アプリか Web で退会して消します。

### 架空の利用者の入れ替え（設計判断 227）

同じ2人は一度しか話さないので、架空の利用者が同じ顔ぶれのままだと、条件に合う組を組み終えたところで挙動テストの
毎晩の AIマッチングが止まります（2026-12-13 の本番で、条件に合う430組のうち420組を組み終えていました）。
そこで、Supabase の定期実行（`sakini-test-agents-retire`）が日本時間の11:35に `retire_test_agents()` を呼び、
作ってから14日たった架空の利用者を、古い順に1日2人まで消します。消した分は、作る定期実行（上の「挙動テスト用の架空の利用者」）が
同じ日の偶数時の5分に1人ずつ作り直し、14:05までに100人に戻ります（その晩1時の AIマッチングに間に合います）。

- 消さない人：会話中（queued・running・talking）の会話がある人と、架空の利用者でない人（テスト用アカウントなど）と
  会話・ブロック・通報のどれかがある人。テスト用アカウントで見ている AIマッチングやメッセージの画面は消えません
- 消した人の会話・提案・判定・本マッチング・メッセージと、その会話の費用の記録（`token_usage`・`private.talk_usage`）も
  on delete cascade で消えます。運営の画面「バッチと費用」と「挙動テスト」の数からも消えます（Anthropic の請求は変わりません）。
  その日の晩の数は、入れ替えの前の11:15に `private.talk_night_stats` に残します（下の「毎晩の数の記録」）
- 挙動テストがオフのとき（運営の画面「挙動テスト」で止めたとき）は何もしません
- 費用の見込み：新しい人1人に条件に合う組は平均約8.5組（2026-12-13 の本番。101人で430組）なので、1日に約17組増えます。
  1組は平均約2.7晩話し（3晩目まで話すのは約3分の2）、発言の考える量が high なら1組 約 $0.007（2026-12-13 の晩の本番：
  1晩目 $0.0021・2晩目 $0.0024・3晩目 $0.0042）なので、1晩 約 $0.12（月 約 $3.7）です。毎晩 約45組晩で、
  組を使い切る前の 12/8〜12/10 の晩（81〜100組晩）の半分くらいです。1日4人なら約2倍（1晩 約 $0.25）で、
  オーナーの判断で2人にしました（人数を変えるときは、マイグレーションで定期実行の command の引数を変える）
- メールの通し番号は999までです（作る処理は、今ある番号の最大の次を使う）。本番は100番まで使っているので、1日2人なら
  約15か月で尽き、作る定期実行がエラーで止まります（`cron.job_run_details` に `test agent number exceeds 999`）。
  それより長く続けるときは、番号の空きを使う直しを入れます

**始め方**：マイグレーション `20261213100000_retire_test_agents.sql` は、main にマージしたあとの自動のデプロイで当たります。
**当てた後の最初の11:35から、入れ替えが始まります**。当てたあと、SQL エディタで次を確かめます。

```sql
-- 定期実行があり、postgres で動くこと（schedule は UTC。日本時間の11:35）
select jobname, schedule, command, username, active from cron.job where jobname = 'sakini-test-agents-retire';
-- 入れ替えの結果（status が succeeded なら動いている。消した人数は記録に残らない）
select status, return_message, start_time from cron.job_run_details
where jobid = (select jobid from cron.job where jobname = 'sakini-test-agents-retire')
order by start_time desc limit 5;
-- 架空の利用者の人数と、いちばん古い人・新しい人の作った日時
select count(*), min(created_at), max(created_at) from auth.users
where email like 'success+sakini-test-agent-%@simulator.amazonses.com';
```

**止め方**：入れ替えだけ止めるときは、SQL エディタで `select cron.unschedule('sakini-test-agents-retire');` を流します。
後片付け（`select public.cleanup_test_agents();`）でも外れます。

### 毎晩の数の記録（設計判断 232）

入れ替え（上）で消えた人の会話と費用の記録は、あとから数え直せません。そこで、Supabase の定期実行
（`sakini-talk-night-stats`）が日本時間の11:15（入れ替えの11:35より前）に `private.record_talk_night_stats(p_replace => true)`
を呼び、その日の1時のバッチの数を非公開の表 `private.talk_night_stats` に1日1行書きます。

- 数えるのは、その日の1時のバッチ（`private.talk_usage` の run_date が今日）で話したすべての会話です。架空の利用者に
  限りません（2人とも架空の利用者の組晩は `fictional_pair_nights` に分けます）
- 残すのは数だけです：組晩（その日に話そうとした（会話, 何晩目）の数）と何晩目ごとの内訳・晩ごとの結果の数・Claude を
  呼んだ回数とトークン（発言・安全の確かめ・AIの感想の種類ごとの内訳も）・1組1晩の所要・発言の数と文字数・
  「本人に聞いてみます」などと保留した発言の数・答え方の段階ごとの数・AIの感想の数と点数・会話の状態ごとの数・
  会話の指示の版。会話の中身・判定の理由・利用者や会話の ID は残しません。列の意味は、マイグレーションの列のコメントにあります
- 表は人も会話も参照しないので、入れ替えや後片付け（`cleanup_test_agents()`）のあとも行は残ります。後片付けでも、
  この定期実行は外れません
- 費用（ドル）は残しません。読むときに、トークンと料金（`apps/web/src/lib/llm-cost.ts` と同じ）から出します（下の SQL）
- 書いてある日を書き直すのは、`p_replace => true` を渡したときだけです（渡さないと
  `talk night stats for … are already recorded` で止まり、前の行のままです）。入れ替えのあとに書き直すと、消えた人の分だけ
  数が減ります。11:15 より後に同じ日のバッチを手で流したときは、その分は入りません（書き直すかは、減る分と比べて決めます）
- まだ来ていない日は書きません。前の日も書けますが、入れ替えで消えた分は数えられません

**始め方**：マイグレーション `20261218110000_talk_night_stats.sql` は、main にマージしたあとの自動のデプロイで当たります。
**当てた後の最初の11:15から書き始めます**（それより前の晩は書きません）。当てたあと、SQL エディタで次を確かめます。

```sql
-- 定期実行があり、postgres で動くこと（schedule は UTC。日本時間の11:15）
select jobname, schedule, command, username, active from cron.job where jobname = 'sakini-talk-night-stats';
-- 書いた結果（status が succeeded なら動いている）
select status, return_message, start_time from cron.job_run_details
where jobid = (select jobid from cron.job where jobname = 'sakini-talk-night-stats')
order by start_time desc limit 5;
```

**読み方**：SQL エディタで読みます（利用者と service role からは読めません）。

```sql
-- 毎晩の数（新しい順）。費用は Claude Haiku 5.5 の料金（100万トークンあたり、入力 $0.10・出力 $0.50・
-- キャッシュの書き込み $0.125・読み出し $0.01。apps/web/src/lib/llm-cost.ts と同じ）で出す
select run_date, pair_nights, pair_nights_by_day, fictional_pair_nights, outcomes,
       round((input_tokens * 0.1 + output_tokens * 0.5 + cache_creation_input_tokens * 0.125
              + cache_read_input_tokens * 0.01) / 1e6, 4) as usd,
       round((input_tokens * 0.1 + output_tokens * 0.5 + cache_creation_input_tokens * 0.125
              + cache_read_input_tokens * 0.01) / 1e6 / nullif(pair_nights, 0), 5) as usd_per_pair_night,
       night_seconds_p50, night_seconds_max, judgments, judgments_ok
from private.talk_night_stats order by run_date desc limit 14;
-- 答え方の段階ごとの、保留した発言の割合（%。none は段階のない人物像で、既定のふつうで話す）
select t.run_date, s.key as strictness, (s.value ->> 'messages')::int as messages,
       round(100.0 * (s.value ->> 'deferring')::int / nullif((s.value ->> 'messages')::int, 0), 1) as deferring_pct
from private.talk_night_stats t cross join lateral jsonb_each(t.messages_by_strictness) s
order by t.run_date desc, s.key;
-- 機械の確かめ（設計判断 234）で捨てて作り直した発言の数。agent は使った発言を作った呼び出し、agent_discarded は
-- 捨てた発言の呼び出し（その日の分だけ。2回とも捨てた晩は retry（やり直しの上限なら failed）に入り、
-- その晩のトークンはほかの失敗と同じく残らない）
select run_date, (usage_by_kind -> 'agent' ->> 'llm_calls')::int as agent_calls,
       coalesce((usage_by_kind -> 'agent_discarded' ->> 'llm_calls')::int, 0) as discarded_calls,
       (outcomes ->> 'retry')::int as retry, (outcomes ->> 'failed')::int as failed
from private.talk_night_stats order by run_date desc limit 14;
-- まだ書いていない今日の数を、書かずに数える（入れ替えの前に読む）
select * from private.talk_night_stats_of((now() at time zone 'Asia/Tokyo')::date);
```

**止め方**：SQL エディタで `select cron.unschedule('sakini-talk-night-stats');` を流します。書いた行はそのまま残ります。

## 8. 運用

- 日次のトークン上限：`service_settings` の `daily_token_limit`（既定1000万）。8割を超えるか、上限で翌日へ回した会話があると、
  `MAIL_OPERATOR_TO` にメールが届く。0 にすると会話を止められる（緊急停止）
- Claude API が止まったとき（設計判断 86）：日次バッチは、使えなかった会話を試した回数に数えずに翌日へ回し、
  3回（`BATCH_API_FAILURE_LIMIT`）続けば残りを始めない。`MAIL_OPERATOR_TO` に「Claude API が使えず、会話を翌日に回しました」が届く。
  Anthropic の稼働状況（https://status.claude.com）と、API キー・残高（クレジット）を確かめる。戻れば次の晩にふだんどおり動く。
  登録の途中の人には「AIの準備ができませんでした。時間をおいてお試しください。」と出る
- サンプル会話だけが毎回「AIの準備ができませんでした。時間をおいてお試しください。」になるとき（設計判断 165）：
  サンプル会話は20〜33秒かかる。画面からワーカーへの要求は、間の Service Connect が `worker_request_timeout_seconds`
  （既定120秒）で切るので、これが当たっていない（指定なしの15秒のまま）と毎回切れる。次で `perRequestTimeoutSeconds` が
  120 かを確かめ、違えば `terraform apply` して、画面とワーカーを入れ替える（3.7）。作れなかった分は1日3回に数えない
  （画面のサーバーが1回分を戻す。設計判断 166）

  ```bash
  aws ecs describe-services --region ap-northeast-1 --cluster sakini-production --services worker \
    --query "services[0].deployments[?status=='PRIMARY'] | [0].serviceConnectConfiguration.services[0].timeout"
  ```

- Claude API の月の支払い上限に当たったとき（設計判断 154）：段階（Start・Build・Scale）ごとに Anthropic が決める上限で、
  Start は月 $500。当たると 429（`enforced_spend_limit_reached`）が返り、上限が上がらない限り翌月1日 9:00（日本時間）まで、
  Claude API を使う機能がすべて止まる。日次バッチは上の「止まったとき」と同じく会話を翌日へ回し、件名を分けて
  「Claude API の月の支払い上限に達し、会話を翌日に回しました」を `MAIL_OPERATOR_TO` に送る。
  Claude Console の Limits（https://platform.claude.com/usage/limits）で、いまの段階と上限を確かめる。段階は利用の実績で
  自動で上がる。急ぐときは同じ画面から Anthropic に相談する。日次のトークン上限が今のまま（1000万）なら、
  月の費用は、発言で考える量によって 約 $27（off）〜52（xhigh）で止まる（いまの high は見込み 約 $35。「9. 費用の目安」）ので
  当たらない。トークン上限を上げるときに、月の費用が段階の上限に収まるかを確かめる
- 費用の目安：Claude Haiku 5.5 は入力 $0.10・出力 $0.50（100万トークンあたり。プロンプトが10万トークン以下の場合）。
  設計書の前提（1日3会話、12ターン）では、利用者1人あたり月 $0.09〜0.16 ほど（プロンプトキャッシュの効き方による）。
  評価（v3）の実測では1会話 $0.0033（判定込み）。数晩の会話（設計判断 197）では、1組が3晩×6発言と毎晩の安全の確かめになり、
  本番の実測で1晩 約 $0.0023（off）〜0.0050（xhigh）。いまの high は1晩 約 $0.003（1組の3晩で 約 $0.009）の見込み。
  全体の見積もりは「9. 費用の目安」。
  実際の額は管理画面の「バッチと費用」と Anthropic の管理画面で確かめる
- AI の費用の内訳と下げ方（設計判断 98）：運営の画面「バッチと LLM 費用」に、直近30日の費用・1会話あたり・
  利用中の人1人あたりと、呼び出しの種類（会話の発言・判定）ごとの費用、会話の発言のキャッシュの効き方を出す
  （入力のうちキャッシュから読んだ割合。Anthropic の目安では、うまく効いている会話は8割以上をキャッシュから読む。
  指示の組み立てを変えたあとに下がったら、毎回変わる内容が指示の前の方に入っていないかを見直す）
  - 今の内訳（評価 v6 の確かめ用48回。1会話 約 $0.0033、人物像2人分の作成を含む）：出力 48%・キャッシュを
    使わない入力 27%・キャッシュへの書き込み 20%・キャッシュからの読み出し 5%。出力（会話の発言・判定・人物像）が
    いちばん大きい
  - 下げ方の候補（見込みの大きい順。本番で変えたものは「状態」に書いた）
    | 候補                               | 見込み                                                                                                                                                                      | 状態                                                                                |
    | ---------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- |
    | Message Batches API（料金が半額）  | 夜の会話の費用の最大50%。ただし会話は12回の順番待ちなので、1晩に約13回の一括処理を順に待つことになり（1回の結果は最大24時間）、待つ間にキャッシュが切れると割引の一部を失う | 見送り。月の Claude の費用が数百ドルになったら、1回の処理にかかる時間を測る試作から |
    | 会話の指示 v2（発言を短くする）    | 評価で1会話の費用 −4%（正しさは同じ）                                                                                                                                       | 既定にした（オーナーの判断。設計判断 96）                                           |
    | 判定の考える量（effort・thinking） | 判定は `thinking` を指定しておらず、Haiku 5.5 の既定（考える・effort medium）で動く。考えた分は出力として請求される                                                         | 新しい内訳で判定の出力を見てから、評価で比べる（費用がかかる）                      |
    | 発言の考える量（thinking）         | サンプル会話の発言は考えない。毎晩の日次バッチの発言は high で考える。評価で費用は考えない設定の1.10倍（xhigh は1.72倍、本番の xhigh は1晩 約2.1倍）                        | 日次バッチだけ high にした（オーナーの判断。12/10。設計判断 219・222）              |
    | 判定2回でキャッシュを分け合う      | 2回の判定の共通部分（会話の全文と2人の人物像）を先に置けば、2回目はその部分が読み出しの料金になる。見込みは判定の入力の量しだい（新しい内訳で測ってから見積もる）           | 指示の並びが変わるので、評価で比べてから                                            |
    | 会話の回数（12回）                 | 回数を減らすと、送り直すやり取りも減る                                                                                                                                      | サービスの中身の判断。評価で比べてから                                              |
  - 見送ったもの：モデルを下げる（すでに一番安い Haiku 5.5）、人物像の作成（1回 約 $0.001 以下で、1晩の会話に比べて小さい）
  - 上の内訳と表の数（1会話12回の発言と判定2回）は、前の流れのもの。数晩の会話（設計判断 197）では、呼び出しの種類に
    「毎晩の安全の確かめ」が加わり、発言は1晩6回・3晩になる。内訳は、新しい流れで最初の数晩を動かしてから測り直す
  - 料金は Anthropic の料金のページ（2026年11月25日に確かめた）：Haiku 5.5 は100万トークンあたり入力 $0.10・
    出力 $0.50・5分キャッシュの書き込み $0.125・読み出し $0.01。Batch API は半額で、キャッシュの割引と重なる
- あなたのAIのすぐの作り直しとサンプル会話（設計判断 153）：どちらも1人24時間に3回まで（`private.rate_limit_rules` の
  `agentGenerate`・`agentPreview`）。初めて作るときも含むが、初めて作るときは、できたときだけ数える（試す回数は別に
  1時間10回まで。`agentCreate`）。1人1日の Claude の費用は 約 $0.013（約2円）までに収まる。
  作り直しが上限に当たっても、直した質問票は夜の処理（毎晩、事前登録の間も）であなたのAIに反映する。
  運営の画面「バッチと費用」の「直近30日に上限に当たった人」に、上限に当たった人数とのべ日数（1人1日1回で数える）が出る。
  多ければ、上限を上げるか、有料で回数を足すかを決める（上限を変えるときは、マイグレーションで決まりを変え、
  共有の `AGENT_DAILY_LIMITS` も合わせる。そろっているかは `security-checks.test.ts` が確かめる）
- 不正な複数アカウント（設計判断 100）：運営の画面「同じ端末・通信元」に、同じ端末（Android の端末 ID）や
  通信元（IP）を使う別々のアカウントが出る（どちらも鍵付きのハッシュで残すので、元の値は出ない）。
  紹介した人と招待された人が端末か通信元を分け合っていたら、紹介の特典を止めてここに出すので、確かめて
  「特典を渡す」か「取り消す」を選ぶ。同じ通信元は、家族や職場、携帯電話の回線でも起きるので、端末と合わせて見る
  - Google Play Console のデータ セーフティで、「Device or other IDs」を集めることを申告する
    （目的は「Fraud prevention, security, and compliance」。共有しない）。プライバシーポリシーの追記は弁護士の確認へ
- 同じ人の二重登録（設計判断 185・188）：同じ受信箱の別名のメールアドレスは、ログインした後に止める（185）。
  年齢確認では書類のとおりの氏名を入れてもらい、審査の画面の「同じ人の可能性」で運営が確かめる（188。手順は
  `docs/review-guide.md` の 2.8）。氏名は審査が済むと消し、承認した人の氏名と生年月日の符号だけを
  `private.identity_name_keys` に残す（鍵は `account-signal-secret`。3.4）。利用停止の人の符号は、退会のあとも残す
  （残す期間は弁護士の確認 #19 で決め、決まったら消す仕組みを足す）。年齢確認の自撮りの顔の数値は、年齢確認のタスクが
  Rekognition のコレクションで照らし合わせ、審査の画面の「顔が似ている人」に出す（設計判断 189。動かし方は 11.3）
  - Google Play Console のデータ セーフティで、「Personal info」の「Name」（ニックネームも含む）に、目的
    「Fraud prevention, security, and compliance」を足す（共有しない。審査が済むまで保存するので、すぐ消す扱いにはしない。
    [Google Play Console ヘルプ](https://support.google.com/googleplay/android-developer/answer/10787469)、2026年12月4日に確かめた）
- 会話の不適切な内容（設計判断 101）：判定の指示 v3 以降（既定は v5。Terraform の `judge_prompt`。ワーカーの `JUDGE_PROMPT`）では、
  毎晩の判定の AI が、相手の AI の発言から、会話に出るべきでない内容（勧誘・売り込み、差別、性的な内容、
  攻撃的な言い方、18歳未満の疑い）を抜き書きとともに挙げる。挙がった会話からは提案を作らず、運営の画面
  「会話の不適切な内容」に、発言した AI の本人と抜き書きを出す。見つかった晩は運営の宛先（`MAIL_OPERATOR_TO`）に
  メールで知らせる（18歳未満の疑いは先に確かめる）。発言は本人の質問票の回答から来ているので、会話のページで前後を
  確かめ、問題があれば画面から利用停止にする（本人にはメールで知らせる）。誤って挙がったものは「問題なし」で閉じる
  - 数晩の会話（設計判断 197）では、毎晩、その晩の発言を本人に見せる前に、安全の確かめの AI が同じ種類の内容を調べる
    （判定は最後の晩だけ）。見つかった晩の発言は本人に見せずに残し（運営の画面だけで読める）、会話を終えて、返事を待っている
    AIマッチングを期限切れにする（1晩目なら AIマッチングを作らない）。前の晩までに見えていた発言は、そのまま本人が読める。
    勧誘の前ぶれは知らせるだけで、会話は続ける。確かめの答えが返らなかった晩は発言を残さず、次のバッチでやり直す
    （続けて失敗すると、1晩目なら AIマッチングを作らず、2晩目からは見えている所までで会話を終える）
  - 評価 v7 で余計な指摘はなく（228回の判定で0件）、判定の正しさも v1 とばらつきの範囲だったので、オーナーの判断で
    v3 を既定にした（設計判断 103）。検出の前に戻すときは `judge_prompt = "v1"`。
    プライバシーポリシーの追記（4.）は弁護士の確認へ
  - 勧誘の前ぶれ（設計判断 104）：判定の指示 v4 では、まだ誘ってはいない話（副業や投資の勉強会を主宰している、
    仲間を増やしている など）も「勧誘の前ぶれ」として運営の画面に出し、メールで知らせる。提案は止めないので、
    その人の質問票の回答やほかの会話も見て、勧誘のために使っていそうなら利用停止にする。評価 v8 で前ぶれを見つけ、
    余計な指摘がなかったので、オーナーの判断で既定にした（設計判断 105）。ワーカーをデプロイする前に、マイグレーション
    `20261125190000_conversation_flag_signs.sql` を適用する（先にデプロイしても会話の保存は止まらないが、前ぶれは
    残らない）。前ぶれを知らせない指示に戻すときは `judge_prompt = "v3"`
  - 18歳未満の疑いと差別の説明の直し（設計判断 202・203）：判定の指示 v5 では、18歳未満の疑いを、発言した AI が
    代わりに話している本人の年齢だけにし（子どもや家族の年齢、本人の学生のころの話は挙げない）、差別から、結婚後の
    働き方や家事の分担などについての本人の希望や考えを除く。毎晩の安全の確かめも同じ説明を使う。評価で v4 の誤った停止
    （家族の年齢の話）がなくなり、見逃しもなかったので、オーナーの指示で既定にした（設計判断 203）。本番の値はタスク定義の
    環境変数にあり、デプロイ（`deploy-aws.yml`）では変わらないので、マージのあとに `terraform apply` をして切り替える
    （`terraform.tfvars` に `judge_prompt` を書いていれば、消すか `"v5"` にする）。直す前に戻すときは `judge_prompt = "v4"`
- 日次バッチの所要時間（負荷試験。設計判断 97・197）：時間のほとんどは AI どうしの会話で、会話の1晩（6発言と安全の確かめ）は
  約15秒と見込む（前の流れの評価で、会話1件（12発言と判定）の時間の中央値が約23秒だったことからの見積もり）。1晩の秒数は
  発言で考える量で変わる。本番の実測（最初の晩の保存から最後の晩の保存まで。並列は既定の4）は、考えない設定の
  2026-12-07 が95晩を約5分（1晩 約13秒）、xhigh の 12/8〜12/10（設計判断 219）が100・92・81晩を約16.6分・14.4分・
  13.1分（1晩 約38〜40秒。評価の1晩の中央 32.4秒の約1.2倍）だった。いまの high（設計判断 222）は、評価の1晩の中央
  18.0秒・20.4秒（v32・v34）に同じ比を掛けて 約22〜25秒と見込み、本番の 12/19・12/20 は35晩・39晩を 約3.6分・3.5分
  （1晩 約25秒・22秒）で、見込みどおりだった（下の表の時間の 約1.5〜1.7倍）。毎日の集計（設計判断 232）と同じ数え方の
  1組の1晩の所要は、平均 25.4秒・22.9秒、最大 47.6秒・37.8秒。
  `BATCH_CONCURRENCY`（Terraform の `batch_concurrency`。既定4）の数だけ、会話の晩を同時に進める。会話は3晩
  続くので、1晩に話す数は、新しい組の1晩目に、前の2晩に始めた会話の続きを足したものになり、3晩目から多くなる。
  手元の DB と仮の会話エンジンで3晩続けて動かして（2026年12月5日）会話以外の時間を測り、1晩15秒として見込むと、
  3晩目は次のとおり（1晩目の新しい組は利用者1人あたり 約0.7件、年齢と居住地の希望が広いと 約0.9件。架空の利用者は
  返事をしないので、3晩目は返事待ちの上限（5人）に近づいて、新しい組が半分ほどに減る）

  | 利用者  | 3晩目に話す晩 | トークン（1晩3万で計算） | 並列4     | 並列8     | 並列16    |
  | ------- | ------------- | ------------------------ | --------- | --------- | --------- |
  | 1,000人 | 1,790件       | 約5,400万                | 約1.9時間 | 約0.9時間 | 約0.5時間 |
  | 2,000人 | 3,662件       | 約1.1億                  | 約3.8時間 | 約1.9時間 | 約1.0時間 |
  | 3,000人 | 5,489件       | 約1.6億                  | 約5.7時間 | 約2.9時間 | 約1.4時間 |
  | 5,000人 | 6,858件（注） | 約2.1億                  | 約7.2時間 | 約3.6時間 | 約1.8時間 |
  - （注）5,000人の3晩目は、続きの晩を読む上限（5,000件。下を参照）に当たり、続きの 約2,350件が翌晩に回った。
    回さなければ 約9,200件で、並列16で 約2.4時間
  - 返事をする人が多いと、返事待ちが減るので、新しい組は3晩目も減りにくい（見送っても、会話は最後の晩まで続く。2人とも
    いいねで本マッチングになった会話は止まる）。新しい組が毎晩1晩目と同じだけできると、1晩に話す数は利用者1人あたり
    約2.2件（1,000人で 約2,200件・並列4で 約2.3時間）、全員が毎晩2人ずつ組まれると3件（1,000人で3,000件・並列4で
    約3.1時間）になる
  - 4時間で終わらないと Sentry Crons が知らせる（1時に始まるので5時）。発言は6時から見えるので、それまでに終われば、
    見える時刻は変わらない（6時を過ぎても壊れはしない。遅れた晩の発言は、残した時刻より後に見せる）。いまの high
    （1晩 約22〜25秒。12/19・12/20 の実測）で並列4で収まるのは、この試験で 約1,300〜1,400人、新しい組が減らなければ 約1,050〜1,200人まで。1,000人を
    超える前に `batch_concurrency` を8に、2,000人を超える前に16にする（`terraform apply`）。xhigh（1晩 約40秒）に戻すと、
    並列4で収まるのは 約650〜800人までなので、500人・1,000人を超える前に上げる。考えない設定（表の1晩15秒）なら、
    並列4で2,000人ほど（新しい組が減らなければ 約1,700人）までで、1,500人・3,000人を超える前に上げる
  - 続きの晩は、1晩に5,000件まで読む（ワーカーの `list_talks_to_continue`。前に話した日が古い順）。超えた分は翌晩に
    回り、その会話は1晩遅れて終わる（運営への知らせはない。毎晩の処理の記録の `talks_to_continue` が5,000件に近ければ
    当たっている）。この試験では利用者 約3,400人、全員が毎晩2人ずつ組まれると 約2,500人で当たる。それより前に、残りも
    同じ晩に話すようにワーカーを直す（読む件数を上げるだけだと、日次バッチのタスクのメモリ（`batch_memory`。既定1GiB）が
    足りなくなるおそれがある）
  - バッチが4時を過ぎるようになると、毎晩のバックアップ（4時。`backup_schedule`）と重なる。写しは pg_dump を始めた時点の
    DB なので壊れはしないが、その晩の残りの会話は翌日の写しに入る。重ねたくなければ、`backup_schedule` と `backup_cron` を
    遅らせる
  - 並列を上げる前に、Claude Console の Limits（レート制限）で、Haiku 5.5 の1分あたりのリクエスト数とトークン数が足りるかを
    確かめる。前の流れの会話1件は約14回の呼び出しで、並列1つで毎分 約40回・入力 約3.7万（キャッシュへの書き込みを含む）・
    出力 約0.8万トークンだった（評価の記録から）。数晩の会話の1晩は、本番の最初の1時の回（2026-12-07）で、1・2晩目が7回の
    呼び出し（6発言と安全の確かめ）、3晩目が9回（最後の判定を含む）で、入力（キャッシュへの書き込みを含む）は1晩目 平均
    約0.7万・2晩目 約1.0万・3晩目 約2.5万、出力は 約0.08万・約0.11万・約0.27万トークンだった。足りないと
    429 が返り、その晩は翌日へ回る（3回続くと残りも翌日へ回し、運営にメールが届く）。Start の段階（Haiku 5.5 は毎分
    4,000回・入力200万・出力40万）でも、前の流れの量なら並列 約50 まで足りる（出力が先に足りなくなる。設計判断 154）。
    発言で考えると出力が増え、xhigh の本番（12/8〜10）では並列1つで毎分 約1万トークンを出力したので、Start の段階では
    並列 約40 まで。いまの high（12/19・12/20）は、1晩の出力が 約3,250〜3,390トークン（xhigh は 約6,700〜7,200）で、
    並列1つで毎分 約0.8〜0.85万トークンなので、並列 約45〜50 まで。
    上限より下でも、使う量が急に増えると 429（`ramp_limit_exceeded`）が返ることがあるので、並列は 4→8→16 と段階を
    踏んで上げる
  - 日次のトークン上限（`daily_token_limit`、既定1000万）には、1晩 約330件・利用者 約110〜190人で当たる（1人あたりの
    会話の晩の数による。「9. 費用の目安」）。利用者が増えたら、1晩に話す数×3万×1.2 を目安に上げる
  - 本番の最初の4晩（2026-12-07〜10）を、DB の記録（`private.talk_usage` の時刻とトークン。AWS のログはこの作業の環境から
    読めないため）で測り、この節の1晩の秒数と並列の目安を直した。1晩のトークン（入力・キャッシュの読み書き・出力の
    合計）の平均は、考えない設定で 約2.5万、xhigh で 約2.7〜2.9万（1晩目 約1.9万・2晩目 約2.4〜2.7万・3晩目 約4.0〜4.8万）
    で、1晩の見込み（3万）は変えない。high に切り替えたあと（12/19・12/20 を同じ記録で測った。呼び出しの数は同じ）は、
    平均 約2.3〜2.4万（1晩目 約1.7万・2晩目 約2.2〜2.3万・3晩目 約3.9〜4.0万）で、見込みは変えない
  - 候補ペアの選定は人数の2乗で増える（手元で5,000人 約14秒、年齢と居住地の希望が広い2,000人 約5秒。ECS の 0.5 vCPU では
    数倍かかる見込み）。1万人を超えるころに、地域ごとに分けて選ぶなどを考える
  - さがすの一覧の候補づくり（設計判断 122）も、同じく人数の2乗で増える（手元で1万人 約39秒と、保存 約4秒。2,000人は
    保存 約0.4秒）。会話を始める前に作るので、会話の時間には影響しない。重くなったら `BATCH_DISCOVER_SIZE`
    （1人あたりの候補の人数。既定100）を下げる
  - 負荷試験のやり方：`cd apps/worker && uv run python evals/load/batch_load.py --users 2000 --nights 3`（手元の Supabase
    だけで動き、Claude は呼ばない。`--nights` で続けて動かす晩の数、`--real-night-seconds` で見込みに使う1晩の秒数
    （既定15）、`--token-limit` でこの実行だけの日次のトークン上限（終わったら戻す）、`--loose` で希望の広い利用者）

- メッセージの受け渡しの負荷（負荷試験。設計判断 176・179）：やり取りの画面（Web・アプリ）を開いている間だけ、本マッチングの
  自分のチャンネル（`chat:{本マッチングの id}:{自分の id}`。非公開）を購読する。お相手がメッセージを送ると、`messages` の
  トリガーが Realtime の Broadcast でメッセージの id だけを知らせ、画面はそのメッセージを RLS 付きで読み直す（送信は RLS 付きで
  `messages` に直接書く。運営の非表示とその取り消しは、2人のチャンネルに知らせる）。手元の Supabase（4 CPU・16GB。Realtime の
  上限を Pro と同じ500・500・500に上げた）で、全員がやり取りの画面を開いたまま送り合うと次のとおり（届くまでは、送り始めてから
  お相手が読み直し終えるまで。DB の CPU は試験の間の平均）

  | 画面を開いている人 | 1人が送る間隔 | 送信     | お相手に届くまで（p50・p95・最大） | 時間内に届かなかった | DB の CPU |
  | ------------------ | ------------- | -------- | ---------------------------------- | -------------------- | --------- |
  | 100人（50組）      | 10秒          | 10通/秒  | 10ms・13ms・19ms                   | 0                    | 4%        |
  | 200人（100組）     | 10秒          | 20通/秒  | 9ms・12ms・30ms                    | 0                    | 8%        |
  | 100人（50組）      | 2秒           | 49通/秒  | 8ms・12ms・60ms                    | 0                    | 18%       |
  | 500人（250組）     | 10秒          | 50通/秒  | 8ms・12ms・38ms                    | 0                    | 17%       |
  | 500人（250組）     | 4秒           | 125通/秒 | 8ms・16ms・37ms                    | 0                    | 40%       |
  - 届くまでのうち、知らせが届くまでが p50 約5ms、読み直しが p50 約3ms。1通の DB の仕事（送る insert・知らせ・読み直し・既読）は
    購読している人の数によらないので、購読が増えても1通の時間は延びない。Realtime の CPU は、500人・4秒間隔でも平均10%。
    2秒間隔の回は、送信の回数制限（1人1分30通）に59通が当たった（受け取りとは関係ない）
  - 移す前（Postgres Changes で `messages` の INSERT・UPDATE を受け取っていたとき。設計判断 176）は次のとおりだった。
    Postgres Changes は、変更1件ごとに、購読している人の数だけ「その人が読めるか」を RLS で確かめ、順番を守るために1本の流れで
    処理する（公式の Benchmarks。DB の計算資源を上げてもあまり速くならない）。1通にかかる DB の時間（Realtime が変更を読み出す
    問い合わせ。`pg_stat_statements` で測った）は、購読100人で 約7.5ms、500人で 約19ms（購読1人あたり 約0.03ms ずつ増える）で、
    手元では購読500人で毎秒 約50通が上限だった（超えると届くまでの時間が際限なく延び、4秒間隔の回に Realtime が配れたのは、
    毎秒 約95件＝約47通）。送信の insert はどの回も p50 約5ms で、遅れたのは受け取りだけ。500人・10秒間隔は2回測り、上限に
    近いため、同じ条件でも届くまでの時間に差が出た

    | 画面を開いている人 | 1人が送る間隔 | 送信     | お相手に届くまで（p50・p95・最大）  | 時間内に届かなかった | DB の CPU |
    | ------------------ | ------------- | -------- | ----------------------------------- | -------------------- | --------- |
    | 100人（50組）      | 10秒          | 10通/秒  | 0.29秒・0.53秒・0.60秒              | 0                    | 13%       |
    | 200人（100組）     | 10秒          | 20通/秒  | 0.27秒・0.58秒・0.69秒              | 0                    | 22%       |
    | 100人（50組）      | 2秒           | 49通/秒  | 0.26秒・0.61秒・0.73秒              | 0                    | 48%       |
    | 500人（250組）     | 10秒          | 50通/秒  | 0.38〜1.3秒・1.0〜2.9秒・1.4〜3.6秒 | 0                    | 79〜85%   |
    | 500人（250組）     | 4秒           | 125通/秒 | 21秒・38秒・42秒                    | 4,364通（58%）       | 103%      |

  - 本番の DB（Micro）は手元より小さいので、同じ量でも CPU の割合は高くなる。β版（目安300人）が全員同時に開いて1人4秒ごとに
    送っても毎秒 約75通で、手元の500人・4秒間隔（毎秒125通）より軽い
  - 上限を超えたとき：同時接続が上限（Pro は500）を超えると、超えた人は購読できない（`too_many_connections`。Web とアプリは
    間を空けて購読し直す）。毎秒の件数が上限を超えると、接続が切られる（`tenant_events`。supabase-js がつなぎ直す）。
    どちらも、送ったメッセージは DB に残り、購読し直したときに取り直す
  - 移したこと（設計判断 179。オーナーの判断で β版の前に）：Broadcast は公式が規模と安全の面で勧める方法で、Supabase の測定では、
    8万人が接続し毎秒1万件の insert を流しても、届くまで中央値 46ms・p95 132ms。知らせはメッセージの id だけにした
    （`realtime.broadcast_changes` は変更前の行（非表示にした元の本文）まで送り、`realtime.messages` に3日ほど残るため）。
    受け取れるのは自分の id で終わるチャンネルだけで（`realtime.messages` の RLS。購読のときに確かめ、つながっている間は
    その結果を使う）、利用者は知らせを送れない。公開チャンネル（Realtime Settings の「Allow public access」）は、新しい画面と
    アプリを出した後に切る（手順は「2. Supabase」）。切るまでは、公開の鍵（publishable key）だけで誰でも公開チャンネルに
    参加して送れる（手元で確かめた。メッセージは RLS で守られて読めないが、Realtime の件数を使われ、Spend Cap がオンだと
    枠を使い切った時点で受け取りが止まる）
  - Realtime の上限と料金（Supabase の Realtime Limits・Pricing。2026年12月に確かめた）

    |             | Pro（Spend Cap オン） | Pro（Spend Cap オフ）                    |
    | ----------- | --------------------- | ---------------------------------------- |
    | 同時接続    | 500                   | 10,000（枠500を超えた分は1,000接続 $10） |
    | 毎秒の件数  | 500                   | 2,500                                    |
    | 毎秒の購読  | 500                   | 2,500                                    |
    | 1か月の件数 | 枠の500万件まで       | 枠500万件を超えた分は100万件 $2.50       |

    件数の数え方：Postgres Changes は、変更1件を受け取る人ごとに1件（移す前は1通で最大2件。2人とも画面を開いているとき）。
    Broadcast は、送る1件＋受け取る人ごとに1件。新しいメッセージはお相手のチャンネルにだけ知らせるので、1通で最大2件
    （運営の非表示とその取り消しは2人に知らせるので、1回で最大4件）。β版で300人が1日15通ずつ送っても、
    1日4,500通×2件×30日＝月 約27万件で、枠の1割未満

  - Spend Cap（組織の Billing の Cost Control。Pro では最初からオン）：オンの間は、Realtime の件数・同時接続などが枠を
    超えると、請求先のメールに知らせが届いて猶予の期間に入り、その品目は次の請求の期間まで使えない（超えた分の請求はない）。
    超え続けると Fair Use の制限がかかり、プロジェクトの一時停止・DB の読み取り専用・すべての API への 402 などが、
    ふつうは組織のすべてのプロジェクトにかかる。オフにすると、枠を超えても動き続け、超えた分を払う（Realtime の上限も
    上の表のとおり上がる）
  - Spend Cap の方針（オーナーの判断）：β版の間はオン（攻撃や不具合による思わぬ請求を防ぐ）。正式公開の前にオフにする
    （利用者が増えて枠を超えたときに、受け取りやサービス全体が止まらないように）。オフにしたら、下の見張りで費用を追う
  - 見張り（週に1回）：組織の使用量の画面（Organization の Usage）で、Realtime Messages と Realtime Peak Connections を
    枠と比べる。プロジェクトの Realtime のレポート（Project Settings > Product Reports > Realtime）で、Connected Clients・
    Broadcast Events（移す前は Postgres Changes Events）・Rate of Channel Joins を見る。β版の間に同時接続が
    400（枠の8割）を超えたら、正式公開を待たずに Spend Cap を切るかを決める
  - 負荷試験のやり方：`pnpm db:start` のあと `pnpm --filter @sakini/web load:messages --pairs 100 --interval 10 --duration 60`
    （psql が要る。手元の Supabase だけで動き、架空の利用者 `loadtest-msg-*@example.invalid` を入れて、終わったら消す。
    `--json` で結果をファイルに書き出す）。手元の Realtime の上限は接続200・毎秒100件・購読毎秒100で Pro より低いので、
    Pro と同じにして測るときは、次で上げる（Realtime のコンテナを立ち上げ直すと元に戻る）

    ```sh
    psql postgresql://supabase_admin:postgres@127.0.0.1:54322/postgres -c "update _realtime.tenants
      set max_concurrent_users = 500, max_events_per_second = 500, max_joins_per_second = 500"
    docker exec supabase_realtime_sakini /app/bin/realtime rpc \
      'Realtime.Tenants.Cache.distributed_invalidate_tenant_cache("realtime-dev")'
    ```

- AIとの会話（設計判断 190・191）：提案を受けた人が、返事をする前にお相手の AI に質問できる。`service_settings` の
  `ai_chat_enabled` が false の間は、画面に話す欄と設定の切り替えを出さず、API は「いまは、お相手のAIと話せません。」を返す
  （これまでの会話は、持ち主の提案の画面で読める）。使えるようにするときは、1.〜6. の順に進める
  1. マイグレーション `20261204170000_ai_chats.sql`・`20261204180000_ai_chat_report_source.sql`・
     `20261204180100_ai_chat_reports.sql`・`20261204180200_test_agent_terms_version_3.sql`・`20261204190000_ai_popularity.sql`・
     `20261204200000_ai_chat_turn_engine.sql` を「2. Supabase」の手順で当ててから、画面とワーカーをデプロイする（3.7）。まだ当てていないほかの機能のマイグレーションも一緒に
     当たるので、それぞれの節の順番も確かめる（Broadcast と、メールの別名での二重登録は、当てたら続けて画面をデプロイする など）
  2. 規約・プライバシーポリシー・同意画面に AIとの会話を書き足した版（規約の版 2026-12-05。設計判断 191）を出してあること
     （1. のデプロイで出て、全員に同意を取り直す。まだ 2026-12-04 の版を出していなければ、取り直しは1回で済む）。弁護士の確認（#19）は
     正式公開の後に回している（2026-11-26 のオーナーの判断）ので、それより前に使えるようにするときは、#19 に書いた論点（質問を
     持ち主が読むことと、運営の確認への同意が、通信の秘密の同意として足りるか など）のおそれを踏まえて、オーナーが決める。
     同意の項目の文（`CONSENT_ITEMS`）はアプリに組み込んでいて、規約の版はサーバーから読むので、古いアプリで取り直すと、
     AIとの会話の質問の確認が入っていない前の文のまま同意してしまう。1. のデプロイのあと、新しい版のアプリ（テスターに配っている
     版も）をすぐ配る。一般に公開した版があるときは、ストアで新しい版が出そろってから、アプリの最低バージョン（「8. 運用」。
     設計判断 78）を上げる
  3. 返事の指示の版を確かめる：ワーカーの `AI_CHAT_PROMPT`（Terraform の `ai_chat_prompt`。既定は `v3`。設計判断 195）。
     `terraform plan` で、ワーカーのタスク定義の `AI_CHAT_PROMPT` が `"v3"` になることを確かめてから `terraform apply` する
     （この変数を足した版を当てる前は、変数がなく、ワーカーのイメージの既定の版で動く）。返事ごとに、作った部品の名前と版
     （`claude`・`0.1.0+aichat-v3` のように、版の末尾が返事の指示の版）が `ai_chat_turns` に残る（設計判断 196。下の SQL）
  4. 費用の見込み（1往復ごとに Claude を1回呼ぶ）を確かめる。評価（設計判断 195）のトークン数と Claude Haiku 5.5 の料金
     （`apps/worker/evals/pricing.py`）では、返事1回あたり約 $0.00014、キャッシュが効かなくても約 $0.0005。下の
     `ai_chat_daily_token_limit`（既定500万）で止まるので、1日あたり約 $0.19〜0.7 まで。1人が1日に送れるのは最大30回（10回×3人）
  5. 管理画面の「AIとの会話の確かめ」（`/admin/ai-chat-flags`）の「使えるようにする」で true にする（運営者の操作の記録に残る）。
     止めるときも同じ画面の「AIとの会話を止める」
  6. 確かめる：事前登録の間（`service_phase` が prelaunch）は、日次バッチが挙動テスト（`test_matching`）のテスト用アカウントと
     架空の利用者のあいだでしか提案を作らないので、使えるのはテスト用アカウントだけ（本物の利用者には提案が届かない。設計判断 141）。
     テスト用アカウントに届いた架空の利用者からの提案の画面で、お相手の AI に、ふつうの質問・人物像に書かれていないこと（本人に
     聞くよう返すか）・指示の書き込み（5. の画面に勧誘の前ぶれとして出るか。運営へのメールは1時間ごとのタスクから）を送る。
     話す欄が出ないときは、提案が返事待ちで期限内か、両方とも年齢確認が済んでいるかを確かめる（`private.ai_chat_open_for`）。
     使ったトークンは `private.ai_chat_daily_usage` で見る。返事の版が `0.1.0+aichat-v3` で残っているかは、下の SQL で確かめる。
     β版にして本物の利用者に開く前に、2. の弁護士の確認の扱いを決め直す
     本番では、2026-12-05 に 1.〜5. を済ませた。2. は、弁護士の確認より前に、テスト用アカウントだけで使えるようにすると
     オーナーが決めた（アプリはまだ配っていない）。6. の確かめは、テスト用アカウントに返事待ちの提案ができてから
  7. 上限を変えるときは、SQL（Supabase の SQL Editor）で次の値を変える（例：
     `update public.service_settings set value = '5' where key = 'ai_chat_turns_per_day';`）。今の値と今日（日本時間）の返事の数は、
     同じ管理画面で見られる
  - `ai_chat_turns_per_day`（既定10回）：1人のお相手の AI と1日に話せる回数。`ai_chat_people_per_day`（既定3人）：1日に話せる人数。
    どちらも日本時間の0時に戻る
  - `ai_chat_daily_token_limit`（既定500万）：全員の分を合わせた1日（日本時間）のトークンの上限で、毎晩の会話の
    `daily_token_limit` とは別に数える。超えたらその日は新しい質問を受け付けず、「今日はAIとの会話が混み合っています。…」と出る。
    使った量は `private.ai_chat_daily_usage` で見られる
  - 返事は、持ち主の人物像とプロフィール、AIどうしの会話だけをもとに作る（ワーカーの `engine/chat.py`）。連絡先や URL の
    ある質問は Claude に送らずにはじく。返事を作れなかった質問は消し、1日の回数に数えない
  - 返事の指示の版を変えたら、版ごとの返事の数と、運営に知らせた質問の数（うち勧誘の前ぶれ）を比べる（設計判断 196。
    `20261204200000_ai_chat_turn_engine.sql` より前の返事は、名前と版が空の行に入る）

    ```sql
    select t.engine_name, t.engine_version,
           count(*) as replies,
           count(*) filter (where exists (
             select 1 from public.ai_chat_flags f where f.turn_id = t.id)) as flagged,
           count(*) filter (where exists (
             select 1 from public.ai_chat_flags f
             where f.turn_id = t.id and f.category = 'solicitation_sign')) as solicitation_signs
    from public.ai_chat_turns t
    where t.answered_at >= now() - interval '30 days'
    group by 1, 2
    order by 1, 2;
    ```

- AIマッチングのあと、AI どうしが数晩話す流れ（設計判断 197）：毎晩1時のバッチが組を選んですぐ AIマッチングにし、AI どうしが
  3晩（1晩6発言）話す。発言は見える時刻（深夜1〜6時を除き、約3分の2は19時〜翌1時）を過ぎてから本人に見え、いいねは2晩目の
  6時から（見送りはいつでも）、返事の期限は会話が終わってから72時間。出すときは、1.〜6. の順に進める
  1. マイグレーション `20261205100000_talk_status.sql`・`20261205100100_multi_day_talks.sql`・
     `20261205100200_test_agent_terms_version_4.sql` を「2. Supabase」の手順で当ててから、画面とワーカーをデプロイする（3.7）。
     当ててからデプロイするまでは、前のワーカーが前の流れ（1回で話し終える会話）のまま動き、その会話は新しい画面でもそのまま読める
  2. 日次バッチの時刻を1時にする：`terraform plan` で、EventBridge Scheduler の時刻（`batch_schedule`）が `cron(0 1 * * ? *)`、
     ワーカーの `BATCH_CRON`（Sentry Crons の見張り。`batch_cron`）が `0 1 * * *` になることを確かめてから `terraform apply` する
     （`terraform.tfvars` に前の時刻を書いているときは消す）。1. のデプロイのあと、21時になる前に済ませる。新しいワーカーが21時に
     動いても壊れはしないが、その晩の発言が21時〜翌1時に詰まり、4時間後の1時にもう一度動いて新しい組も作る
  3. 規約の版（2026-12-06）：1. のデプロイで、新しい流れを書いた規約・プライバシーポリシー・同意画面が出て、前の版に同意した人には
     同意の画面が出る（設計判断 175）。利用規約の第12条のとおり、変更後の内容と効力が生じる日を、その日より前にサービス上で
     知らせる（管理画面の「お知らせ」）。利用者に不利益な変更にあたるかはオーナーが決め、あたるときはメールでも知らせる。
     出す日が 2026-12-06 より後になるときは、`TERMS_VERSION` を効力が生じる日に直してからデプロイする
  4. アプリはまだ配っていないので、アプリの最低バージョン（設計判断 78）は上げない。配った版があるときは、新しい版がストアで
     出そろってから上げる（前の版のアプリは、会話の途中の表示と、いいねを受け付け始める時刻を知らない）
  5. 最初の1時のあと、毎晩の処理の記録（`/sakini/production/batch` の `run_daily_matching finished`）で、`created_sessions`（新しい組）・
     `talks_to_continue`（続きの晩）・`saved_nights`（発言を残した晩）・`withheld_talks`（見せずに終えた晩）・`deferred`（トークン
     上限で翌日へ回した）・`tokens_used` を確かめる。最初の発言が見える時刻（6時より後）を過ぎたら、10分ごとのタスクの記録
     （`talk notifications finished`）の `started` と `mails`・`pushed` で、AIマッチングの始まりの知らせが出ていることを確かめる
  6. 「バッチと費用」で、1晩あたりの実際のトークンと費用を見て、日次のトークン上限（`daily_token_limit`）と、バッチが1晩に見込む
     トークン（ワーカーの `BATCH_NIGHT_TOKEN_ESTIMATE`。既定3万。Terraform の変数にはしていないので、変えるときは
     `infra/terraform/app/ecs.tf` の環境変数に足す）を見直す。会話が3晩続くので、1晩に話す件数は前の流れより多い
     （下の「日次バッチの所要時間」と「9. 費用の目安」）
  - 会話の長さ（`plan_limits` の `talk_days`・`turns_per_day`）と、発言を見せる時刻の決まり（`service_settings` の
    `talk_schedule`）は SQL で変えられる。会話の長さは、変えた後に1晩目を話す会話から使う（途中の会話は、始めたときの長さのまま）
  - AIとの会話の返事の指示を新しい流れの言い回しにした `v4` は、評価の前なので既定にしていない（`ai_chat_prompt` は `v3` のまま）
  - 本番では、2026-12-05 に 1. を済ませた（マイグレーションは Claude が Supabase のコネクタで当て、画面とワーカーは `283acc7`）。
    2. は、12/6 の1時より後に、自動のデプロイを始めるとき（3.7.1 の 1.）の `terraform apply` で当てた。それまでは21時のままで、
    12/5 の21時の回が新しいワーカーで動いた（37組の1晩目。発言は21時〜翌1時に詰まった）。この37組は、いいねの受付（1晩目の
    日の翌朝6時）が2晩目より1日早く、会話の版（`agent_sessions.engine_version`）は1晩目のときの `talk-v1` のまま（2晩目からは、
    その晩のワーカーで話す）
  - 12/6 の1時の回はなかったので、12/6 の 9:50 に日次バッチを手で動かした（3.8。9:50〜9:53）。12/5 の37組は、いいねの受付が
    早かったので、この回の初めに架空の利用者の自動の返事（74件）が入り、11組が本マッチングになって1晩で会話を終えた。
    残りの26組の2晩目と、新しい32組の1晩目を話し、58晩すべてを残した
  - 最初の1時の回（2026-12-07）は 1:01〜1:06 に、12/5 の26組の3晩目・12/6 の32組の2晩目・新しい37組の1晩目の95晩を話し、
    すべて残した（見せずに終えた晩・失敗・やり直しは0。新しい組の版は `judge-v5`・`talk-v4`）。5. は DB の記録
    （`private.talk_usage`・`agent_messages`・`proposals`）で確かめた（AWS のログはこの作業の環境から読めないため）。
    発言570件の見える時刻は 12/7 6:00〜12/8 0:59 で、6時より前はなく、AIマッチングの始まりの知らせ
    （`proposals.opened_notified_at`）は見える時刻から10分以内に付いていた。Sentry は確かめられていない（この作業の環境の
    Sentry のコネクタからは Sakini のプロジェクトが見えない。前の版で「未解決のエラーは0件」と書いたのは、見えないまま
    数えたもので誤り。2026-12-10 に直した。オーナーが sentry.io で確かめる。2026-12-18 に、コネクタから見える組織に
    プロジェクトを作り直した。5.）。6. の1晩の
    トークン（入力・キャッシュの読み書き・出力の合計）は、1晩目 平均 約1.5万・2晩目 約2.2万・3晩目（最後の判定を含む）
    約4.3万で、この回の合計は 約240万（日次の上限1000万の4分の1ほど）。上限と1晩の見込み（3万）は変えていない。
    同じ時刻に自動のデプロイ（文書だけの変更で、マイグレーションはなし）が重なったが、日次バッチは別のタスクで動くので
    影響はなかった
  - 発言で考える量を xhigh にした3回（2026-12-08〜10。設計判断 219）は、話した晩が 100・92・81 で、見せずに終えた晩・
    失敗・やり直しは0。最初の晩の保存は 1:02ごろ、最後は 1:15〜1:19（1晩 約38〜40秒。12/7 の約3倍）。AIマッチングの
    始まりの知らせは、見える時刻が来た分はすべて10分以内に付いていた。1晩のトークンの平均は 約2.9万・2.7万・2.7万で、
    出力が 約5倍（平均 約0.14万→約0.67〜0.72万。考えた分）になり、入力は発言が短くなった分だけ減った。費用
    （`evals/pricing.py` の公開価格で数えた額）は1回 $0.50・$0.43・$0.38（1晩 約 $0.0047〜0.0050。12/7 の考えない設定の
    $0.0023 の約2.1倍）で、7割が出力。発言の長さは平均 152字から 約80字になった。「本人に聞いてみます」のような保留の
    言い回しが出た組は、その晩の 36%・45%・57%（12/7 は 5%）と増え、1晩目から xhigh で話した組は2晩目・3晩目も使い
    続けた。3晩とも xhigh で話した組（12/10 に判定）の AIの感想は OK が 46%（22/48。12/7 は 60%）で、組が少なく確かな
    差とまでは言えないが、オーナーの判断で high に変えた（設計判断 222）

- 毎晩のAIの会話の上限（設計判断 124）：返事をしていないAIマッチングが `plan_limits` の `max_pending_proposals`（既定5人）に
  達した人には、返事をするか期限が切れるまで会話を作らない（AI どうしが話している途中のものも数える。設計判断 197）。
  `service_settings` の `matching_inactive_days`（既定7日）Web もアプリも開いていない人は、日次バッチの対象とさがすの一覧から
  外れ、開くと翌晩から戻る。どちらも SQL で値を変えられる。
  使っていない人の分の Claude の費用はかからないので、費用は「最近開いている人」の数で見積もる（数晩の会話では、話している
  途中の会話は、開いていない人・お休み中の人・毎晩の自動のAIマッチングを止めた人の分も、最後の晩まで続く）

- 審査（年齢確認・写真）と、審査につながる通報の対応の手順は、`docs/review-guide.md`（運営の審査の手引き）にまとめている
- 通報：未対応の通報が `report_suspend_threshold`（既定3件）に達した人は、日次バッチの対象から自動で外れる
  - 通報には種類がある（設計判断 75）。18歳未満の疑いは、件名に「至急」が付いたメールが届き、通報の一覧の先頭に出る。
    通報された人は、運営が対応するまで日次バッチの対象から外れる（1件で外れる）。年齢確認の書類と自撮りは審査の時点で
    消しているので、写真とメッセージを確かめ、18歳未満と確かめたら利用停止にする。確かめきれないときは、下の
    「本人確認のやり直しを頼む」で書類と自撮りを出し直してもらう（設計判断 177）。違ったら「問題なしとして閉じる」と、対象に戻る
  - なりすまし（写真が本人でない）の疑いがあるときは、通報の詳細の画面の「本人確認のやり直しを頼む」で、
    年齢確認（書類と指定のポーズの自撮り）を出し直してもらう（設計判断 83）。本人にメールが届き、承認するまで
    AIマッチングとメッセージはお休みになる。年齢確認の審査の画面では、新しい自撮りとプロフィールの写真が並ぶので、
    同じ人かを見比べる。違うときは却下し、写真を非表示にするか利用停止にする。プロフィールの写真は、初めての年齢確認でも
    自撮りの横に並び、違う人の写真はそこから非表示にできる（設計判断 177）
  - 通報の詳細の画面から、通報された人のメッセージ・写真・ニックネームを非表示にできる（設計判断 65）。
    メッセージは元に戻せる（元の本文は運営だけが見られる）。写真とニックネームは本人にメールで知らせる。
    操作はすべて `moderation_actions` に、誰が・いつ・何を・なぜと一緒に残り、通報の詳細の画面の「非表示の記録」で見られる
- AI の内容の報告（設計判断 74）：利用者が AIどうしの会話・自己紹介・あなたのAI・AIとの会話の返事（設計判断 191）を報告すると、運営にメールが届く。
  管理画面の「AIの報告」で、報告したときの内容を見て対応済みか問題なしにする。同じ傾向の報告が続くときは、会話の指示や検査を直す
- メッセージの通知：新しいメッセージを15分読まなかった人に、メールで1回知らせる（同じお相手からは、読むまで次を送らない。設計判断 64）。
  10分ごとのタスク（`python -m sakini_worker.message_notifications`）で、ログは `/sakini/production/batch`。失敗すると運営に通知が届く
- 運営への通知（設計判断 66）：1時間ごとのタスク（`python -m sakini_worker.ops_alerts`）が、`MAIL_OPERATOR_TO` にメールする
  - 通報の急増：直近24時間（`report_spike_window_hours`）の通報が5件（`report_spike_threshold`）以上
  - 審査の滞留：24時間（`review_backlog_hours`）以上待っている年齢確認・写真の審査がある
  - 注意のメッセージ（設計判断 79）：お金・投資・副業の話、対価を伴う交際の誘い、外部への誘導などを含み、運営がまだ確かめていないメッセージがある。
    管理画面の「注意のメッセージ」で、問題なしか非表示にする（非表示は通報のときと同じく、元の本文は運営だけが見られる）
  - AIとの会話の確かめてほしい質問（設計判断 190）：提案のお相手の AI に話しかけた人の質問に、勧誘・差別・性的な内容・
    攻撃的な言い方・18歳未満の疑い・勧誘の前ぶれが見つかり、運営がまだ確かめていないものがある。管理画面の
    「AIとの会話の確かめ」（`/admin/ai-chat-flags`）で確かめ、必要なら利用停止にする。
    その質問と返事は、話しかけられた AI の持ち主には見せていない（勧誘の前ぶれだけは見せる）
  - 同じ通知は24時間（`ops_alert_cooldown_hours`）送り直さない。基準はどれも `service_settings` で変える
- 年齢確認の出し直しの上限（設計判断 80）：却下が3回（`age_verification_max_rejections`）に達した人は、画面から出し直せず、
  メールと画面でお問い合わせ（種類：登録・ログイン・退会）へ案内される。審査の画面には、これまでの却下の回数と、
  却下すると上限に達することが出る。お問い合わせが届いたら、却下の理由と書類・自撮りの撮り方を案内し、
  本人の書類で出し直せそうなら、管理画面の「出し直しの上限に届いた人」（`/admin/age-verifications/retries`）で
  「出し直せるように戻す」を押す（それより前の却下は数えない。操作の記録に残る。設計判断 177）。
  お問い合わせのメールの「ログイン中の利用者ID」と見比べ、手順は `docs/review-guide.md` の 3.。
  他人の書類を試している疑いがあるときは戻さない

- メールアドレスの変更（設計判断 82）：ふだんは利用者が設定から変える（新しいメールアドレスで確かめると変わり、前のメールアドレスにお知らせが届く）。
  前のメールアドレスを使えなくなった人はログインできないので、お問い合わせ（種類：登録・ログイン・退会）で受ける。
  ログインはメールアドレスだけで行うため、変えるとアカウントを渡すことになる。次をすべて確かめてから変える
  1. お問い合わせのメールアドレス（新しいメールアドレス）に返信し、登録した前のメールアドレス・ニックネーム・生年月日・
     お住まいの都道府県・登録したおおよその時期を書いてもらう（運営からは登録の内容を伝えない）
  2. 管理画面と Supabase の Table Editor で、`profiles` の内容と全部合うことを確かめる。合わない・少しでも疑わしいときは変えない
  3. 次のように流す（有料会員なら、`STRIPE_SECRET_KEY` も渡すと決済サービスの顧客のメールアドレスもそろう）。
     ほかの人が使っているメールアドレス・審査用アカウント・退会済みの人は、何も変えずに止まる

  ```bash
  cd apps/web
  NEXT_PUBLIC_SUPABASE_URL=https://<ref>.supabase.co SUPABASE_SECRET_KEY=<secret キー> \
  CHANGE_EMAIL_FROM=<前のメールアドレス> CHANGE_EMAIL_TO=<新しいメールアドレス> \
    node scripts/change-email.mjs
  ```

  4. 新しいメールアドレスに、変えたことと、ログインの方法（ログインの画面で新しいメールアドレスを入れる）を返信する。
     前のメールアドレスにも、変えたことを知らせる（届かなくてもよい）

- アプリの最低バージョン（設計判断 78）：古いアプリを止めるときは、Supabase の SQL エディタで次を流す。それより古いアプリは、起動したときと前面に戻ったときに、アップデートのお願いの画面だけを出す

  ```sql
  update public.service_settings set value = '"0.2.0"', updated_at = now() where key = 'min_app_version';
  ```

  - 値はアプリの `app.json` の `version`。ストアで新しい版が出そろってから上げる（`"0.0.0"` に戻すと案内を出さない）

- security.txt（設計判断 78）：`/.well-known/security.txt` の `Expires`（`apps/web/src/app/.well-known/security.txt/route.ts`）を、
  毎年その日より前に1年先へ延ばす。脆弱性の連絡は、お問い合わせフォームの種類「セキュリティ（脆弱性の報告）」で届く
- 障害などのお知らせ（設計判断 69）：管理画面の「お知らせ」で出すと、終わりにするまでトップとログイン後の画面の上部に出る。
  「メールで知らせる」は、利用中・お休み中の全員に1回だけ送る（メールの通知をオフにした人にも届く）。
  Supabase 自体が止まっているときは画面にもメールにも出せないので、運営の SNS などで知らせる
- 運営者の操作の記録（設計判断 85）：管理画面の「操作の記録」に、運営が身分証・メッセージなどを見たことと、
  審査や利用停止などの操作が新しい順に出る（利用者IDを押すと、その人への操作だけになる）。記録は追記だけで消せない。
  運営のスクリプトでメールアドレスを変えたときも残る
- 漏えい・乗っ取りの疑い（設計判断 148）：`docs/incident-response.md` の順に、記録を始める・止める・残す・調べる・
  報告する・知らせる・直す。報告の期限は知った時から数える（個人データは、速報がおおむね3〜5日以内、確報が30日以内。
  出す先は本社の所在地を管轄する総合通信局等）
- 年齢確認の書類の残り（設計判断 148）：月に1回、`docs/incident-response.md` の 9. の SQL を流し、審査の済んだ書類と
  自撮りが残っていないかを確かめる
- 公開後に追う指標：管理画面の「概要」に、設計書の6つの指標（年齢確認完了率・1人あたり提案数・本人承認率・マッチ数・往復率・1人あたりLLM費用）を出す。
  期間は直近7日（LLM費用は直近30日の会話のトークン数から計算した目安）
- 利用状況の推移（設計判断 91）：「概要」の「推移（直近8週）」に、週ごとの新規登録・年齢確認・AIマッチング・本マッチング・
  メッセージの開始・新しい有料会員と、週の終わりの有料会員の数を出す。有料会員の数は、運営への通知のタスク（1時間ごと）が
  `daily_counts` に残すので、タスクを動かし始めた日から出る
- 利用者の声（設計判断 94）：管理画面の「利用者の声」に、直近90日の本マッチングのあとの一言（5段階と、ひとこと）・
  退会の理由（件数と、ひとこと）・ご意見（ホームと、お問い合わせの「ご意見・ご要望」）が出る。誰のものかは出さない。
  お問い合わせの「ご意見・ご要望」は、これまでどおりメールでも届く
- 判定の偏り（設計判断 95）：管理画面の「判定の偏り」に、直近30日の、判定された側の性別・年代・地方ごとの OK の割合・
  点数の平均・1人あたりの紹介の数が出る。判定が30件以上あり、OK の割合が全体と10ポイント以上違う組には「差が大きい」が付く。
  月に1回ほど見て、印があれば会話と判定の中身を確かめる（好みや居住地の条件による差のこともある）
- 毎晩のバックアップ（設計判断 88）：毎晩4時に、DB と承認済みの写真を AWS の S3 に写す（30日残す）。
  失敗すると「定期のタスク（夜のバッチ・バックアップなど）が失敗しました」のメールが届く。対応と戻し方は「10. バックアップと復旧」
- サービスの段階：事前登録 → β版（全員無料）→ 正式公開（料金あり）。管理画面の「サービスの段階」で切り替える
  - β版の公開と正式公開のときは、登録している利用者（利用中・お休み中で、メールの通知がオンの人）にお知らせのメールを送れる。
    送信は切り替えの API の中で行う（同時に5通ずつ。ロードバランサーは300秒まで応答を待つ。`alb_idle_timeout`）。数千人を超えたら、ワーカーのジョブに移すことを考える
  - 正式公開に切り替える日は、利用規約（第6条）のとおり、サイトやメールであらかじめ利用者に知らせる
  - 事前登録の間に受け取った女性の紹介の特典（AIの会話）は、事前登録から切り替えた日から数え直される
- 規約・プライバシーポリシーを改定するとき（設計判断 255）：効力が生じる日の7日前までに、画面とメールの両方で知らせてから版を上げる
  1. `packages/shared/src/terms-revision.ts` の `UPCOMING_TERMS_REVISION` に、効力が生じる日と変わるところを書いて、Web をデプロイする。
     規約とプライバシーポリシーのページの上に「改定の予定」が出る
  2. 管理画面の「お知らせ」で「規約の改定のお知らせの文を入れる」を押し、内容を確かめて「お知らせを出す」→「メールで知らせる」を押す
     （利用中・お休み中の全員に1回。メールの通知を切った人にも届く）。改定の日まで出しておく。
     途中で障害などのお知らせを出すと置き換わるので、障害が終わったら、改定のお知らせを出し直す（メールは送り直さない）
  3. 効力が生じる日に、規約の文面を変え、`TERMS_VERSION` をその日に上げ、`ANNOUNCED_TERMS_REVISIONS` に効力が生じる日と
     メールで知らせた日を足し、`UPCOMING_TERMS_REVISION` を null に戻してデプロイする（次の項目）。知らせた記録がないか、
     7日空いていないと、テストが落ちて出せない。デプロイの後に、お知らせを終わりにする
- 規約・プライバシーポリシーの版を上げたとき（設計判断 175）：`packages/shared/src/constants/legal.ts` の `TERMS_VERSION` を、
  改定した日（YYYY-MM-DD。いまの値より後の日）に上げて Web をデプロイする（3.7）。前の版に同意した人には、次に開いたときに
  1回だけ同意の画面（「規約が改定されました」）が出る。アプリは版を Web から読むので、アプリを出し直さなくても10分ほどで出る
- AWS の見張り：CloudWatch Logs（画面・ワーカー・日次バッチ・WAF・VPC フローログ）、GuardDuty の検出、CloudTrail の操作の記録。
  異常と費用は運営にメールで届く（3.3 の「運営への通知」）。届いたら、メールに書いてあるログやサービスを確かめる。
  WAF に止められた正しいアクセスがないか、最初のうちは WAF のログ（`aws-waf-logs-sakini-production`）を見る。
  「WAF が同じ IP からの多すぎるアクセスを止めた」の通知（設計判断 183）が届いたら、WAF のログで `rate-limit` に止められた
  IP と道（`/login`・`/auth/confirm` への集中なら、ログインの総当たりの疑い）を確かめる。携帯回線などで多くの人が
  同じ IP を使っているだけなら、`waf_rate_limit` を上げて `terraform apply` する
- AWS の費用：ロードバランサー、NAT ゲートウェイ、常に動かす Fargate のタスク、WAF などは、使った量によらず毎月かかる
  （目安は「9. 費用の目安」）。請求の正は AWS の請求のコンソール
- 調べ物でコンテナに入るときだけ、`enable_ecs_exec` を true にして `terraform apply` し、終わったら false に戻す。
  ECS Exec は根のファイルシステムが読み取り専用だと動かないので、その間だけ書けるようになる（設計判断 149）
- 画面の CSP（設計判断 67）：画面が読み込んだり通信したりしてよい先は、Supabase と Sentry だけ（`apps/web/src/lib/csp.ts`）。
  広告や解析のタグを足すときは、ここに送り先を足す。止められたものは、ブラウザの開発者ツールのコンソールに出る
- 依存パッケージ（設計判断 68）：CI の「依存パッケージの脆弱性の検査」が、JavaScript は重大・高の脆弱性、Python は知られた脆弱性で落ちる。
  上げて直すのが基本で、直せないときは理由を書いて見送る（pip-audit は `--ignore-vuln`）。Dependabot は毎週月曜に更新の PR を作る
  （`.github/dependabot.yml`。メジャーの更新と、Expo・React の版は手で上げる）。
  **セキュリティの更新は、重大・高の知らせ（Dependabot の知らせ。Next.js を含む）が届いてから3日以内に当てる**（設計判断 151）。
  修正の PR の CI が通ったらマージしてデプロイし、すぐに直らないときは、影響のある画面や API を止めるかを決める。
  中の重さ以下は CI では落ちないが、jest などの中で使われる古い版で、上の側の最新の版でも直っていないときは、
  `pnpm-workspace.yaml` の `overrides` で直った版にする（設計判断 128）。古い版に直った版がなく、上げると使う側が動かないときは、
  使う側のパッケージを、呼び方が同じ新しい版に寄せる（設計判断 220）。足したら `pnpm install` で lockfile を作り直し、
  `pnpm audit` と、そのパッケージを使うもの（テスト・アプリのバンドルなど）を確かめる。上の側が直った版を使うようになったら外す
  **オーナー**：GitHub のリポジトリの Settings → Code security（または Advanced Security）で、Dependabot alerts と
  Dependabot security updates を有効にする（脆弱性の知らせと、その修正の PR が届くようになる）
- コードスキャン：リポジトリを非公開にしたため、CodeQL とシークレットスキャンは使えず、外した（設計判断 112。`docs/security-self-check.md`）。
  代わりに、CI の「鍵の紛れ込みの検査（gitleaks）」が Git の履歴を調べる。落ちたら `docs/incident-response.md` の 8.（設計判断 148）。
  GitHub Actions の CI は、非公開のリポジトリでは月 $12 分の無料枠（GitHub Free）を使い、支払い方法がないと使い切ったところで止まる。
  **オーナー**：使った量が 90%・100% になるとメールが届く。止まったら、GitHub の Billing で使った量と予算を確かめる
- 回数制限：API ごとの上限は `apps/web/src/lib/rate-limit.ts`。超えると 429 と「操作が続いたため…」の文言を返す。
  書き込む API を足したら制限も足す（足していないとユニットテストが落ちる）

## 9. 費用の目安（月額）

月間の利用者が数百人のときの見積もりです。2026年11月の東京の料金で、税抜き、1か月＝730時間、無料枠とクレジットは入れていません。
料金は変わるので、見直すときは AWS の価格表（Price List）と各社の料金のページで確かめてください。
使った量で変わる項目は、公開から1か月たったら Cost Explorer の実額で確かめます。

| 項目                                                      | 月額          | 単価と前提                                                                                            |
| --------------------------------------------------------- | ------------- | ----------------------------------------------------------------------------------------------------- |
| Fargate：画面1つ＋ワーカー1つ（常時）                     | $45           | 1つ（0.5 vCPU・1GB、x86）で $22.5。vCPU は1時間 $0.05056、メモリ 1GB は1時間 $0.00553                 |
| NAT ゲートウェイ                                          | $46           | 1時間 $0.062、通信 1GB $0.062                                                                         |
| ロードバランサー                                          | $18           | 1時間 $0.0243、使用量は 1LCU・1時間 $0.008                                                            |
| 公開 IPv4（ロードバランサー2つ・NAT 1つ）                 | $11           | 1つ1時間 $0.005                                                                                       |
| WAF                                                       | $10〜11       | ACL $5、ルール5つ×$1、100万リクエスト $0.60（2027年2月1日から料金の形が変わる）                       |
| GuardDuty                                                 | $1〜6         | 使った量で変わる。操作の記録100万件 $4.72、通信と DNS の記録 1GB $1.18                                |
| Secrets Manager                                           | $3.2〜4.0     | 1つ月 $0.40 × 8つ（アプリのプッシュ通知・Google Play の課金・iPhone への通知を使うと11）              |
| CloudWatch Logs                                           | $1〜3         | 使った量で変わる。取り込み 1GB $0.76、保存 1GB 月 $0.033                                              |
| 日次バッチ                                                | $0.3〜1.4     | 毎晩20〜90分                                                                                          |
| メッセージの通知（10分ごとのタスク）                      | $2.2          | 1回1分（Fargate の最小の請求）×1日144回                                                               |
| 毎晩のバックアップ（KMS の鍵・S3・タスク）                | $1〜2         | KMS の鍵 $1。S3 とタスクは量で変わる（数 GB まで $1 未満）                                            |
| 運営への通知（1時間ごとのタスク）                         | $0.4          | 1回1分×1日24回                                                                                        |
| ロードバランサーのアクセスの記録（S3）                    | $0〜1         | S3 に送る料金はかからず、置く分だけ。数百人なら保存は 1GB ほどの見込み                                |
| その他（Route 53・ECR・SES・CloudTrail の保存・アラーム） | $1〜3         | SES は1,000通 $0.10、ホストゾーンは月 $0.50                                                           |
| **AWS の合計**                                            | **$140〜154** | 1ドル159円で約2.2〜2.4万円                                                                            |
| Supabase Pro                                              | $25           | 計算資源 $10 分の枠が付き、いちばん小さい Micro が賄える。利用者（MAU）10万人・DB 8GB・通信250GB まで |
| Claude API（Haiku 5.5）                                   | $17〜35       | 下を参照                                                                                              |
| Sentry                                                    | $0            | 無料の Developer プラン（1人・エラーは月5,000件まで・Crons と稼働監視の見張りは1つずつ）              |
| **全体**                                                  | **$180〜214** | 約2.9〜3.4万円。Stripe は決済ごとの手数料だけ                                                         |

- インターネットへの送信は、月100GBまでの無料枠に収まる見込み（超えた分は 1GB $0.114）
- Supabase の Realtime（やり取りの画面の受け取り）は、Pro の枠（月500万件・同時接続500）に収まる見込み。β版で300人が
  1日15通ずつ送っても月 約27万件。Spend Cap を切った後に枠を超えた分は、100万件 $2.50・同時接続1,000 $10
  （「8. 運用」のメッセージの受け渡しの負荷。設計判断 176・179）
- Claude：前の流れ（1回で12発言）では、評価（v3）の実測で1会話 $0.0033（判定込み）、1人1晩3会話までで、100人で月 約 $15 だった。
  数晩の会話（設計判断 197）は、1組が3晩で18発言と毎晩の安全の確かめ（3回）になる。本番の最初の4晩（2026-12-07〜10。
  架空の利用者どうし）の実測では、1晩（1組の1晩分。最後の晩は AIの感想も）が、考えずに返す off で 約 $0.0023、
  xhigh で 約 $0.0047〜0.0050（約2.1倍。費用の7割が出力）。いまの high（設計判断 222）は、評価で off の約1.1倍だが、
  xhigh が評価の1.7倍に対し本番で2.1倍だったので、本番は1晩 約 $0.003（1組の3晩で 約 $0.009）と見込む。
  毎晩の新しい組は1人2人までだが、会話が3晩続くので、1晩に話す件数は、負荷試験（返事をしない架空の利用者）の3晩目で
  利用者1人あたり 約1.8件、全員が毎晩2人ずつ新しく組まれると3件（前の流れは 約0.8〜1件）。100人で月 約 $17〜28。
  日次のトークン上限（既定1000万）を、1晩 約3万トークン（実測は平均2.5〜2.9万）で割ると1晩 約330件で、
  利用者 約110〜190人で上限に当たり、残りは翌晩へ回る（運営にメールが届く。続きの晩を先に話すので、途中の会話は止まらず、
  新しい組が後になる）。費用はトークンの上限で止まる。100万トークンあたりの単価は、実測で off が 約 $0.091、
  xhigh が 約 $0.172 で、上限まで使うと月 約 $27 と 約 $52。high は見込みでその間の 約 $0.10〜0.12、月 約 $30〜35。
  上限を2倍にすると、費用の上限も2倍になる。high に替えた後の数晩の実額で、ここを直す。
  さがす（設計判断 122・123）で選んだお相手との会話は毎晩の枠の外で、1人1日3人とログインボーナス（7人分まで）の分だけ増える。
  100人が毎日3人ずつ選ぶと、新しい組が1晩 約300件、3晩続くので1晩 約900件が足され、いまの上限を大きく超える。
  使われ方を見て `daily_token_limit` を上げる
- 利用者が増えたら、`terraform.tfvars` の変数を変えて `terraform apply` する
  - `web_min_count = 2`：画面を常に2つにし、片方のゾーンが止まっても動き続ける。月 約 $22 増える
  - `container_insights = "enabled"`：タスクごとの細かい指標。指標1つ月 $0.30 で、月 約 $8〜20 増える
- ARM（Graviton）にすると Fargate は2割安い（イメージを ARM 用に作るよう、CI とデプロイを直す必要がある）
- NAT をやめてタスクに公開 IP を付けると月 約 $40 下がるが、しない（タスクがインターネットから直接見える住所を持ち、守りが一段弱くなる）

### 9.1 Supabase と「AWS だけ」の比べ（設計判断 107）

DB・ログイン・ファイル・リアルタイムの部分だけの月額です（2026年11月の東京の料金、税抜き。画面とワーカーの AWS はどちらでも同じなので除く）。
使う量は、1人あたり DB 2MB・写真 1.5MB・外への送信 月15MB・メッセージ 月200件、同時につなぐ人は利用者の3%と置いた仮の値です。

| 月間の利用者 | Supabase（Pro） | AWS だけ（DB 1台） | AWS だけ（DB 2台） |
| ------------ | --------------- | ------------------ | ------------------ |
| 数百人       | $25             | $22                | $43                |
| 1万人        | $77             | $88                | $164               |
| 10万人       | $425            | $1,930             | $2,300             |

- AWS だけの構成は RDS for PostgreSQL・Cognito・S3・AppSync Events。差のほとんどは Cognito の1人ごとの料金
  - メールのコードでのログインがある Essentials は1人 $0.015（月1万人まで無料）。Lite（1人 $0.0055 から）では
    コードの部分を自前で作ることになり、10万人で $1,075（DB 1台）
- DB 2台は、別のゾーンに予備を置く構成（Multi-AZ）で、稼働率 99.95% の約束が付く（1台は 99.5%）。
  Supabase の稼働率の約束は Enterprise だけで、DB の自動の切り替え（Multigres）は招待制の試験提供（2026年11月）
- 監査の報告書（SOC 2・ISO 27001）や DB への閉じた接続（PrivateLink、試験提供）が要るときは Supabase の Team
  （月 $599。Pro の $25 の代わり）。10万人で月 約 $1,000
- AWS だけに作り直すなら、一度だけ PR 15〜20本（DB の読み書き 約280か所、ログイン 39か所、RLS のポリシー 47、
  ファイル 21か所、リアルタイム 2か所と知らせを送る DB のトリガー1つ）。利用者のログインはパスワードを使わないので、
  移るときにパスワードを移す問題はない
- 見直すときの条件は設計判断 107。料金は変わるので、見直すときは AWS の価格表と Supabase の料金のページで確かめ直す

## 10. バックアップと復旧（設計判断 88）

DB と写真は、次の2つで守ります。どちらにも、年齢確認の書類と自撮りは入りません（審査が終わりしだい消すため）。

| 種類                                 | 中身                                                                   | 残す期間 | 戻せる時点                                          |
| ------------------------------------ | ---------------------------------------------------------------------- | -------- | --------------------------------------------------- |
| Supabase の毎日のバックアップ（Pro） | DB の全部。写真などのファイルは入らない                                | 7日      | 1日ごとの時点。プロジェクトを消すと一緒に消える     |
| AWS への写し（毎晩4時）              | DB（public の全部と、auth の利用者とログインの方法）と、承認済みの写真 | 30日     | 毎晩の時点。Supabase のプロジェクトを失っても戻せる |

- 写しに入れないもの：審査前の写真（位置情報が残っている）と、ログインのセッション・使い捨てのコード・二要素認証の鍵・ログインの記録（漏れると悪用できる）
- 写しは S3 の `sakini-production-backup-<アカウントID>` に、自前の KMS の鍵で暗号化して置きます。写しを読むたびに鍵を使うので、
  誰がいつ読んだかが CloudTrail に残ります。写しを消しても前の版が残す期間のあいだ残り、バックアップのタスクには版を消す権限がありません
- 退会した人のデータも、写しには30日ほど残ります（プライバシーポリシーの 9.）。期間を変えるときは、`backup_retention_days` とポリシーを一緒に直します
- Supabase CLI の標準の戻し方（`schema.sql` を流す）は、auth と storage のスキーマを丸ごと外すので、auth.users のトリガー（登録したらプロフィールを作る）と
  Storage のポリシーが戻りません。Sakini では、新しいプロジェクトにマイグレーションを当ててから、データだけを流します（`python -m sakini_worker.backup restore`）

### 10.1 はじめに（オーナー）

1. 実在の人の登録を受け付ける前に、Supabase の組織を Pro にする（2.）
2. Supabase のダッシュボードの「Connect」で「Session pooler」の接続文字列をコピーし、パスワードを入れて、Secrets Manager の
   `sakini/production/database-url` に入れる（3.4）。ECS からは IPv4 で出るので、IPv6 の Direct connection ではなく Session pooler を使う。
   パスワードがわからないときは、データベースの設定の「Reset database password」で作り直す
3. `terraform apply` で、置き場（S3）・鍵（KMS）・タスク（`sakini-production-backup`）・毎晩4時の予定ができる
4. 一度手で動かし、写しができたことを確かめる（サブネットとセキュリティグループは `terraform output backup`）

   ```bash
   aws ecs run-task --region ap-northeast-1 --cluster sakini-production --launch-type FARGATE \
     --task-definition sakini-production-backup \
     --network-configuration 'awsvpcConfiguration={subnets=[<subnet-…>,<subnet-…>],securityGroups=[<sg-…>],assignPublicIp=DISABLED}'
   aws s3 ls --recursive s3://sakini-production-backup-<アカウントID>/db/
   ```

ログは `/sakini/production/batch` の `backup/` で始まるストリームで、最後の行に集計の JSON が出ます。
失敗したときは、運営に「定期のタスク（夜のバッチ・バックアップなど）が失敗しました」のメールが届き、Sentry Crons（`sakini-nightly-backup`）も知らせます。
写真を写せなかったとき、写真の写しを一度にたくさん消そうとしたとき、前の写しには利用者がいたのに DB が空のときも、写さずに失敗として止まります。
大勢の退会など本当に減ったのか、接続先や DB の読み違いかを確かめてください。

### 10.2 戻し方

起きたことに合わせて選びます。どの方法でも、戻した時点より後の登録・メッセージ・支払いの変化は戻りません。
トップのお知らせ（8. の「障害などのお知らせ」）で利用者に伝えます。

1. **一部の行を誤って変えた・消した**：本番は止めずに、写しを手元の Supabase に戻して（10.3 の手順）要る行を探し、本番を SQL で直す
2. **DB 全体がおかしい**（壊れたマイグレーションなど）：Supabase のダッシュボードの Database → Backups で戻したい日を選び、Restore する。
   戻している間はプロジェクトが使えない（長さは DB の大きさによる）。写真のファイルはそのまま残る
3. **Supabase のプロジェクトを失った**（消した・アカウントを失った）：AWS の写しから、新しいプロジェクトに戻す
   1. 新しいプロジェクト（東京）を作り、組織が Pro であることを確かめる
   2. 写しの `db/<日付>/manifest.json` の `latest_migration` までのマイグレーションを当てる（2. の `db push`。リポジトリをその版に合わせる。違うと restore が止まる）
   3. Secrets Manager の `supabase-secret-key`・`supabase-secret-key-worker`・`supabase-secret-key-backup`（新しいプロジェクトで部品ごとに作る）と `database-url` を新しいプロジェクトの値にし、`terraform.tfvars` の `supabase_url` を変えて `terraform apply`
   4. 戻すタスクを動かす（10.1 の 4. の `run-task` に、コマンドを替える指定を足す）。ログの最後の JSON に、表ごとの行数の違い（`mismatches`）と、
      出し直しをお願いする審査の数が出る。戻す先にすでに利用者がいると、何も変えずに止まる。
      写真の一部が戻らなかった（`photos_failed`）ときは、`restore` に `--photos-only` を足してもう一度流す（何度流してもよい）

      ```bash
      --overrides '{"containerOverrides":[{"name":"backup","command":["python","-m","sakini_worker.backup","restore","--date","2026-12-01"]}]}'
      ```

   5. 2. の Auth の設定（URL、メールのテンプレート、SMTP、ワンタイムコード、送信上限、MFA）をし直す
   6. 画面は GitHub の変数（`NEXT_PUBLIC_SUPABASE_URL`・`NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`）を変えてデプロイし直す。
      アプリは `EXPO_PUBLIC_*` を変えた新しい版をストアに出す（それまでの版は前のプロジェクトにつなごうとして使えない）
   7. 利用者は全員ログインし直し、運営者は認証アプリを登録し直す。審査待ちだった年齢確認と写真は画像がないので、却下して出し直しをお願いする
   8. 有料会員：戻した時点より後の Stripe の Webhook のイベントを送り直す（ダッシュボードの Resend はイベントから15日まで、
      Stripe CLI の `stripe events resend` は30日まで）

### 10.3 練習（年に1回と、DB の形を大きく変えたとき）

手元の Supabase で、写す → DB を消してマイグレーションだけにする → 戻す、を通します。手元に PostgreSQL 17 の `pg_dump` と `psql` がなければ、
DB のコンテナの中のものを使います（あれば `BACKUP_PG_DUMP`・`BACKUP_PSQL` は付けず、`DATABASE_URL` のポートを 54322 にする）。

```bash
cd apps/worker
wrap="docker exec -i -e PGHOST -e PGPORT -e PGUSER -e PGPASSWORD -e PGDATABASE supabase_db_sakini"
export DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:5432/postgres
export BACKUP_PG_DUMP="$wrap pg_dump" BACKUP_PSQL="$wrap psql"
export BACKUP_TARGET=file:///tmp/sakini-backup-drill
export SUPABASE_SECRET_KEY=<pnpm exec supabase status の SECRET_KEY>
uv run python -m sakini_worker.backup                                            # 写す
(cd ../.. && pnpm exec supabase db reset)                                        # 手元の DB を消す（マイグレーションだけが残る）
uv run python -m sakini_worker.backup restore --date "$(TZ=Asia/Tokyo date +%F)" # 戻す
rm -rf /tmp/sakini-backup-drill
```

戻したら、ログの JSON の `mismatches` が空であること、ログインと写真の表示ができることを確かめます。
β版の前に一度、本番の写しを一時的な新しいプロジェクトに 10.2 の 3. の手順で戻して確かめ、終わったらそのプロジェクトを消すと安心です。

| 日付       | 場所 | 規模                                              | 結果                                                                                                                                                                                                                                                                                                            |
| ---------- | ---- | ------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 2026-11-25 | 手元 | 30表・7,257行（利用者473人）、承認済みの写真186枚 | 写す5秒、戻す3秒。30表の行数と写真の中身が一致。auth.users のトリガーと Storage のポリシーはマイグレーションから戻り、戻した人のログイン・本人の行だけが見えること・新しい登録でプロフィールができることを確かめた。二度目の restore は止まった。CLI の標準の手順ではトリガーとポリシーが戻らないことも確かめた |

## 11. 年齢確認の機械の確認（設計判断 174）

審査待ちの年齢確認を、30分ごとに機械でも確かめます（`python -m sakini_worker.age_check`。Terraform の `enable_age_checks`。既定は止めている）。

- 書類の名称・発行者・生年月日と、自撮りの手の形：Claude（Amazon Bedrock の東京。`age_check_model`、既定 `anthropic.claude-haiku-5-5`）。
  氏名・住所・番号などは書き写させない
- 自撮りの顔と書類の顔：Amazon Rekognition（東京）の DetectFaces と CompareFaces。似ている度合いが `age_check_face_similarity`
  （既定95）より低いと、目視で確かめる点に挙げる
- 結果は `age_verification_checks` に残し、運営の画面「年齢確認の審査」の各申請と、「機械の確認と運営の判断（過去90日）」の表に出す
- β版の間は**影の運用**：機械は承認も却下もしない。運営はこれまでどおり目視で決める。機械が読み取った生年月日・名称・発行者は、
  審査が済むと消える（結果と理由は、運営の判断と比べるために残す）
- 画像はタスクのメモリの中だけで扱い、ファイルにもログにも残さない。ログに出すのは申請の ID と結果の種類だけ

### 11.1 動かす前に（オーナー）

1. **プライバシーポリシーを改定して公開する**：次の追記案を弁護士の確認（#19）に回し、ほかの直しとまとめて規約の版を上げる
   （版を上げると全員に同意し直しをお願いするので、まとめて1回にする）。公開してから 6. へ進む

   > （利用目的の年齢確認の項に）提出された書類と自撮りの画像は、運営者が目視で確かめるほか、確認の補助として、機械で
   > 書類の名称・発行者・生年月日を読み取り、自撮りの顔と書類の顔写真が同じ人かを照合します。機械の結果だけで承認・却下を
   > 決めることはありません。読み取りと照合には、Amazon Web Services（AWS）の東京リージョンのサービス（Amazon Rekognition、
   > Amazon Bedrock）を使います。画像は処理の中だけで扱い、AWS のサービスの改善には使わせません。読み取った値は審査が済んだら
   > 削除します
   - AWS の契約の相手の会社名（請求の画面で確かめる）を書くか、委託として扱うかクラウドサービスの利用として扱うかは、
     弁護士と確かめる

2. **Rekognition に渡した画像を、AWS のサービスの改善に使わせない**：AWS の説明では、Rekognition などの AI サービスは、断らないと
   内容をサービスの改善（モデルの学習を含む）に使うことがあり、そのために東京の外に置くこともある。AWS Organizations の
   「AI サービスのオプトアウトポリシー」で、すべての AI サービスを断る（AWS のドキュメントの「Opt out from all supported AWS AI services」の
   例をそのまま使う）。組織がなければ作る（このアカウントが管理アカウントになる）。断ると、その目的で置かれた写しは消える。
   効いているかは次で確かめる（`optOut` が出る）

   ```bash
   aws organizations describe-effective-policy --policy-type AISERVICES_OPT_OUT_POLICY
   ```

3. **Bedrock のデータの保持を「保持しない」（`none`）にする**（AWS のドキュメントの「Data retention - Amazon Bedrock」）。Bedrock は、
   プロンプトと答えを学習に使わず、モデルの提供元にも渡さない。ただし、モデルによっては安全の確認のために最大30日保持する。
   保持が要るモデルは `none` では要求がエラーになるので、7. で動くことを確かめる（エラーなら、そのモデルの保持の条件を確かめてから
   `age_check_model` を選び直す）
4. **Bedrock の東京で、Anthropic の Claude Haiku 5.5 を使えるようにする**（Anthropic のモデルを初めて使うときは、利用の目的などの
   申し込みが要る）
5. **マイグレーション `20261203130000_age_verification_checks.sql` を当ててから、画面とワーカーをデプロイする**（3.7）。
   画面の「年齢確認の審査」は、この表と関数を読むので、当てる前に新しい画面を出すと、審査のページが開けない
6. `terraform.tfvars` に `enable_age_checks = true` を足して `terraform apply`（予定・タスク・ロール・セキュリティグループができる）
7. 確かめる：30分以内に、CloudWatch Logs の `/sakini/production/batch`（ストリームの名前が `age-check/` で始まる）に
   `age checks finished` の行が出て、`"ok": true` であること。審査待ちの申請に「機械の確認：…」が出ること
8. 東京の中だけで動いているかを確かめる：数日後に、Cost Explorer で Bedrock の使用タイプ（Usage type）が東京（`APN1` で始まる）の
   ものだけであること。ほかの地域のものがあれば `age_check_model` を見直す

本番では、2026-12-05 に 5. を済ませました（`enable_age_checks` は false のまま。1.〜4. と 6. 以降はまだ）。

### 11.2 運用

- 失敗したとき：AWS・Bedrock・Supabase の失敗は「確認できなかった（やり直し待ち）」として残り、30分あけて3回までやり直す。
  失敗が3件続くと、その回は残りを次の回に回し、タスクの失敗として運営にメール（「定期のタスクの失敗」）と Sentry で知らせる。
  ログの `error=` の種類（`AccessDeniedException` など）で、権限・モデルの申し込み・データの保持の設定を見直す
- 同じ申請でタスクが落ち続けるとき：ログの最後の `age check: verification=...` の次の申請が原因のことがある。その申請を目視で
  審査すれば、審査待ちでなくなるので止まる。大きすぎる画像（6,000万画素を超える）は、広げる前に「画像を開けない」にする
- 結果の見方：「目視で確かめる点がある」は、理由（書類の生年月日が申告と違う・顔が似ていない・指定と違うポーズ など）を
  先に見る。「3つとも確かめられた」でも、承認・却下は目視で決める
- 自動の承認を入れるか（正式公開の前に決める）：「機械の確認と運営の判断」の表で、「3つとも確かめられた」のに運営が却下した数が
  十分に少ないか（0 に近いか）と、運営が承認したうちの機械も確かめられた割合（目視が減る分）を見る。入れるときは、届出の
  「児童でないことの確認の方法」（`docs/filings.md`）とプライバシーポリシーの文も変える（変更の届出が要る）
- 止める：`enable_age_checks = false` で `terraform apply`（予定・タスク・ロールが消える。残した結果は画面に出たまま）
- 費用：1件ごとに Rekognition を2回（DetectFaces・CompareFaces）、Claude を2回（書類と自撮り。画像1枚ずつと短い答え）呼ぶ。
  タスクは30分ごとに数分（0.25 vCPU・1 GB）。料金は AWS の料金のページで確かめ、実際の額は Cost Explorer で見る

### 11.3 顔の数値での二重登録の照らし合わせ（設計判断 189）

同じタスク（30分ごと）の中で、機械の確認より先に、審査待ちの年齢確認の自撮りを、Amazon Rekognition（東京）のコレクションの顔と
照らし合わせます（Terraform の `enable_face_matching`。既定は止めている。機械の確認とは別に有効にできる）。

- 自撮りの顔で、コレクションの中の似ている顔（似ている度合いが `face_match_similarity` 以上。既定90。20人まで）を探してから
  （SearchFacesByImage）、自撮りのいちばん大きい顔を登録する（IndexFaces）。コレクションに残るのは顔の画像に戻せない数値だけで、
  画像は要求の中で渡すだけ。顔に付ける外部の ID は申請の ID（氏名やメールアドレスは渡さない）
- 結果は `private.identity_faces`・`identity_face_matches` に残し、運営の画面「年齢確認の審査」の各申請に「顔が似ている人」として出す
  （見方は `docs/review-guide.md` の 2.9）。同じ人かを決めるのは運営
- 却下した申請と、ふつうに退会した人の顔は、DB のトリガーが消す順番待ち（`private.identity_face_deletions`）に入れ、次の回の
  タスクが Rekognition から消す。利用停止の人の顔は、登録し直しを止めるため退会後も残す（期間は弁護士の確認 #19 で決める）
- 承認した人の顔は残す（あとから申請した人と照らし合わせるため）。有効にする前に承認した人の顔はない
- 運営者と審査用のアカウント（`review_accounts`）は照らし合わせない

1. プライバシーポリシーに顔の数値の記載があること（設計判断 188 の改定で先に入れた。規約の版を上げて公開してあること）
2. 11.1 の 2.（AI サービスのオプトアウトポリシー）を済ませる（Rekognition に渡す自撮りを、AWS のサービスの改善に使わせない）
3. マイグレーション `20261204160000_identity_faces.sql` を当ててから、画面とワーカーをデプロイする（3.7）。画面の「年齢確認の審査」は
   この関数を読むので、当てる前に新しい画面を出すと、審査のページが開けない
4. `terraform.tfvars` に `enable_face_matching = true` を足して `terraform apply`（コレクション `sakini-production-faces` と、
   年齢確認のタスク・予定・ロールができる。機械の確認を止めたままなら、ロールに Bedrock と顔の検出・照合の権限は付かない）
5. 確かめる：30分以内に、CloudWatch Logs の `/sakini/production/batch`（ストリームの名前が `age-check/` で始まる）の
   `age checks finished` の行で、`"faces"` が `"enabled": true` で、全体が `"ok": true` であること。審査待ちの申請に
   「顔の数値の照らし合わせ：…」か「顔が似ている人」が出ること
6. Google Play Console のデータ セーフティで、「Photos」の目的に「Fraud prevention, security, and compliance」が入っているかを
   確かめ、なければ足す（共有しない）

本番では、2026-12-05 に 3. を済ませました（`enable_face_matching` は false のまま。ほかはまだ）。

### 11.4 顔の照らし合わせの運用

- 失敗したとき：AWS・Supabase の失敗は、30分あけて3回までやり直す（機械の確認と同じ `AGE_CHECK_MAX_ATTEMPTS`）。3回とも失敗した
  申請は照らし合わせないまま（画面は「まだ済んでいません」）なので、目視だけで審査する。失敗が3件続くと、その回は残りを次の回に回し、
  タスクの失敗として運営にメール（「定期のタスクの失敗」）と Sentry で知らせる。ログは `face match: verification=... outcome=...`
- 顔を消せないとき（権限の誤りなど）：ログに `face deletions failed` が出て、タスクの失敗として知らせる。消す順番待ちは残るので、
  直せば次の回に消える。順番待ちの数は Supabase の SQL エディタで見る

  ```sql
  select count(*) from private.identity_face_deletions;
  ```

- 似ている度合いの下限（`face_match_similarity`）：別の人ばかり出るなら上げ、同じ人を見落としていたら下げる
- 止める：`enable_face_matching = false` で `terraform apply`。**コレクション（利用停止の人の分を含む、顔の数値のすべて）が消える**。
  DB の照らし合わせの結果は残り、画面に出たまま。また有効にすると空のコレクションから始まり、それまでの人とは照らし合わせられない
- 費用：申請1件ごとに2回（SearchFacesByImage・IndexFaces）。東京では1枚 0.0013 ドル（月100万枚まで）、顔の保存は1,000件で
  月 0.013 ドル（AWS の価格表〔Price List API の東京の Amazon Rekognition〕。2026-09-11 版で確かめた）。たとえば申請が月1,000件なら
  約 2.6 ドル、顔が1万件たまって月 0.13 ドル。消す（DeleteFaces）と一覧（ListFaces。登録の途中で止まった顔を探すときだけ）を含めた
  実際の額は Cost Explorer で見る
