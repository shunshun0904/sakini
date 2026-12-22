# ---------------------------------------------------------------- 全体

variable "project" {
  description = "名前の頭に付ける（AWS のリソース名・タグ）"
  type        = string
  default     = "sakini"
}

variable "environment" {
  description = "環境の名前（production など）。状態はこの名前ごとに分ける（backend.hcl の key）"
  type        = string
  default     = "production"
}

variable "region" {
  description = "AWS のリージョン。Supabase と同じ東京にそろえる"
  type        = string
  default     = "ap-northeast-1"
}

variable "deletion_protection" {
  description = "ロードバランサーを誤って消さないようにする（本番は true のまま）"
  type        = bool
  default     = true
}

variable "alb_access_logs" {
  description = "ロードバランサーのアクセスの記録を S3 に残す（log_retention_days の日数で消す。設計判断 115）"
  type        = bool
  default     = true
}

variable "log_retention_days" {
  description = "CloudWatch Logs にログを残す日数"
  type        = number
  default     = 90
}

# ---------------------------------------------------------------- ドメイン

variable "domain_name" {
  description = "本番のドメイン（例：sakini.example.jp）。画面の URL とメールの差出人に使う"
  type        = string
}

variable "route53_zone_id" {
  description = "domain_name を置く Route 53 のホストゾーンの ID（証明書の確認・ロードバランサー・メールの DNS レコードを作る）"
  type        = string
}

variable "redirect_www" {
  description = "www.<domain_name> で開いた人を domain_name へ転送する（設計判断 111）。domain_name を app.example.jp のような下の階層にしたときは false"
  type        = bool
  default     = true
}

variable "corporate_domain" {
  description = "企業サイト（株式会社 Agent Dynamics）を出すホスト名（例：corp.sakini.example.jp。設計判断 181）。同じロードバランサーと画面のタスクで出す。空なら作らない。route53_zone_id のゾーンにレコードを作るので、domain_name の下の階層にする"
  type        = string
  default     = ""

  validation {
    condition = var.corporate_domain == "" || (
      endswith(var.corporate_domain, ".${var.domain_name}") &&
      var.corporate_domain != "www.${var.domain_name}" &&
      can(regex("^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$", var.corporate_domain))
    )
    error_message = "corporate_domain は、domain_name の下の階層の小文字のホスト名にする（www.<domain_name> は転送に使うので使えない）。"
  }
}

# ---------------------------------------------------------------- ネットワーク

variable "vpc_cidr" {
  description = "VPC のアドレスの範囲"
  type        = string
  default     = "10.20.0.0/16"
}

variable "nat_gateway_count" {
  description = "NAT ゲートウェイの数（1 は安く、2 は片方のゾーンが止まっても外へ出られる）"
  type        = number
  default     = 1
  validation {
    condition     = contains([1, 2], var.nat_gateway_count)
    error_message = "nat_gateway_count は 1 か 2 にしてください。"
  }
}

variable "enable_interface_endpoints" {
  description = "ECR・CloudWatch Logs・Secrets Manager への通信を VPC エンドポイント経由にする（NAT を通さない。月の費用が増える）"
  type        = bool
  default     = false
}

variable "flow_log_traffic_type" {
  description = "VPC フローログに残す通信（REJECT＝断ったものだけ、ALL＝すべて）"
  type        = string
  default     = "REJECT"
  validation {
    condition     = contains(["REJECT", "ALL", "ACCEPT"], var.flow_log_traffic_type)
    error_message = "flow_log_traffic_type は REJECT・ALL・ACCEPT のどれかにしてください。"
  }
}

# ---------------------------------------------------------------- コンテナ

variable "image_tag" {
  description = "ECS が使うイメージのタグ。デプロイのワークフローが同じタグに新しいイメージを載せて入れ替える"
  type        = string
  default     = "main"
}

variable "web_cpu" {
  description = "画面のタスクの CPU（1024 = 1 vCPU）"
  type        = number
  default     = 512
}

variable "web_memory" {
  description = "画面のタスクのメモリ（MiB）"
  type        = number
  default     = 1024
}

variable "web_min_count" {
  description = "画面のタスクの最小の数（初期は 1 で費用を抑える。2 以上にすると、片方のゾーンが止まっても動き続ける）"
  type        = number
  default     = 1
}

variable "web_max_count" {
  description = "画面のタスクの最大の数（CPU の使用率で増減する）"
  type        = number
  default     = 4
}

variable "worker_cpu" {
  description = "ワーカーの内部API のタスクの CPU"
  type        = number
  default     = 512
}

variable "worker_memory" {
  description = "ワーカーの内部API のタスクのメモリ（MiB）"
  type        = number
  default     = 1024
}

variable "worker_desired_count" {
  description = "ワーカーの内部API のタスクの数"
  type        = number
  default     = 1
}

variable "worker_request_timeout_seconds" {
  description = "画面からワーカーの内部API への1回の要求を、間の Service Connect が待つ秒数。指定しないと15秒で切れ、サンプル会話（20〜33秒）が毎回失敗する。画面が待つ60秒（apps/web/src/lib/worker.ts）より長くし、打ち切りは画面に任せる（設計判断 165）"
  type        = number
  default     = 120

  validation {
    # 画面が待つ60秒以下だと、画面より先に切れる。HTTP のつなぎっぱなしの既定（5分）を超えると、そちらで切れる
    condition     = var.worker_request_timeout_seconds > 60 && var.worker_request_timeout_seconds <= 300
    error_message = "worker_request_timeout_seconds は61〜300秒にしてください（画面が待つ60秒より長く、5分以下）。"
  }
}

variable "batch_cpu" {
  description = "日次バッチのタスクの CPU"
  type        = number
  default     = 512
}

variable "batch_memory" {
  description = "日次バッチのタスクのメモリ（MiB）"
  type        = number
  default     = 1024
}

variable "enable_message_notifications" {
  description = "未読のメッセージの通知と、AI どうしの数晩の会話の知らせ（始まり・終わり・途中。設計判断 197）を定期に動かす（夜のバッチと同じタスク定義）"
  type        = bool
  default     = true
}

variable "message_notifications_schedule" {
  description = "メッセージと AI どうしの会話の通知を動かす間隔（EventBridge Scheduler の式）。15分読まれなかったメッセージと、見える時刻を過ぎた AIマッチングの始まり・会話の終わりを知らせる"
  type        = string
  default     = "rate(10 minutes)"
}

variable "enable_ops_alerts" {
  description = "運営への通知（通報の急増・審査の滞留）を定期に動かす（夜のバッチと同じタスク定義）"
  type        = bool
  default     = true
}

variable "ops_alerts_schedule" {
  description = "運営への通知を確かめる間隔（EventBridge Scheduler の式）。基準は service_settings で変える"
  type        = string
  default     = "rate(1 hour)"
}

variable "enable_renewal_reminders" {
  description = "3・6・12か月のプランの更新の前のお知らせを毎日送る（夜のバッチと同じタスク定義。設計判断 133）"
  type        = bool
  default     = true
}

variable "renewal_reminders_schedule" {
  description = "更新の前のお知らせを送る時刻（EventBridge Scheduler の式。日本時間）。更新日の7日前から1回だけ送る"
  type        = string
  default     = "cron(0 10 * * ? *)"
}

variable "google_play_sync_schedule" {
  description = "Google Play の課金の同期（通知の取り出し・期限の近い購入の確かめ直し・紹介の特典）を動かす間隔（設計判断 106。google_play_enabled のときだけ）"
  type        = string
  default     = "rate(10 minutes)"
}

variable "google_play_pubsub_subscription" {
  description = "Google Play の通知（Real-time developer notifications）を取り出す Pub/Sub のサブスクリプション（projects/<プロジェクト>/subscriptions/<名前>）。空なら通知は取りに行かず、確かめ直しと紹介の特典だけをする"
  type        = string
  default     = ""
}

variable "enable_ecs_exec" {
  description = "ECS Exec（動いているコンテナに入る）を許す。調べ物のときだけ true にする"
  type        = bool
  default     = false
}

variable "container_insights" {
  description = "ECS の Container Insights（enabled・enhanced・disabled）。初期は disabled で費用を抑える（CPU とメモリの基本の指標は残り、画面の数の増減もそれで動く）"
  type        = string
  default     = "disabled"
}

# ---------------------------------------------------------------- アプリの設定（秘密でないもの）

variable "supabase_url" {
  description = "Supabase の URL（https://<プロジェクトの ref>.supabase.co）"
  type        = string
}

variable "android_app_package" {
  description = "Android アプリのパッケージ名（App Links の確認用。設計判断 99）。決まるまでは空（確認用のファイルは 404）"
  type        = string
  default     = ""
}

variable "android_app_cert_sha256" {
  description = "Android アプリの署名の証明書の SHA-256 の指紋（カンマ区切り。Play Console のアプリの署名の鍵の証明書）"
  type        = string
  default     = ""
}

variable "apple_app_id" {
  description = "iOS アプリの ID（チーム ID.バンドル ID。ユニバーサルリンクの確認用）。決まるまでは空"
  type        = string
  default     = ""
}

variable "judge_prompt" {
  description = "判定の指示の版（v5＝今の本番。v4 の、会話に出るべきでない内容の説明のうち、18歳未満の疑いを話している本人の年齢だけにし、差別から本人の希望や考えを除いた版。設計判断 202・203。v4＝その前の本番で、会話に出るべきでない内容と、勧誘の前ぶれ（知らせるだけ）を書き出す。設計判断 101・104・105。前ぶれを知らせない指示は v3、検出の前は v1、さらに前は v0。v2 は評価で確かめ用が下がったので使わない）"
  type        = string
  default     = "v5"

  validation {
    condition     = contains(["v0", "v1", "v2", "v3", "v4", "v5"], var.judge_prompt)
    error_message = "judge_prompt は v0・v1・v2・v3・v4・v5 のどれかにしてください。"
  }
}

variable "agent_prompt" {
  description = "会話の指示の版（v2＝今の本番。以前の指示に戻すときは v0。設計判断 96。v3 は相手に合わせて本人の考えや習慣を変えないことを足した版で、評価で見送った。設計判断 158）"
  type        = string
  default     = "v2"

  validation {
    condition     = contains(["v0", "v1", "v2", "v3"], var.agent_prompt)
    error_message = "agent_prompt は v0・v1・v2・v3 のどれかにしてください。"
  }
}

variable "ai_chat_prompt" {
  description = "AIとの会話（設計判断 190）の返事の指示の版（v3＝今の本番。評価のうえオーナーの判断で切り替えた。v1 は以前の指示。v2 は評価で見つかった点を直した版で、本人に聞くよう伝える・指示の書き込みを勧誘の前ぶれとして知らせる・前のメッセージを書き出さない。v3 は v2 に、勧誘と前ぶれの境目を足した版。設計判断 195。v4 は v3 の言い回しを、AIマッチングのあと数日かけて話す流れに合わせた版。設計判断 197）"
  type        = string
  default     = "v3"

  validation {
    condition     = contains(["v1", "v2", "v3", "v4"], var.ai_chat_prompt)
    error_message = "ai_chat_prompt は v1・v2・v3・v4 のどれかにしてください。"
  }
}

variable "push_enabled" {
  description = "アプリのプッシュ通知を送るか（設計判断 102・178）。ワーカー（日次バッチ・10分ごとのメッセージの通知）と画面（メッセージを送った直後の通知）の両方に効く。true にする前に、EAS のプロジェクトでアプリを作り、Expo に Android の送信の鍵を登録する（docs/deployment.md）"
  type        = bool
  default     = false
}

variable "expo_access_token_enabled" {
  description = "Expo のプッシュ通知の安全の設定を強めたとき true にする。秘密 expo-access-token を作り、日次バッチ・メッセージの通知・画面に渡す（値は手で入れる）"
  type        = bool
  default     = false
}

variable "web_push_enabled" {
  description = "iPhone への通知（ホーム画面に追加した Web へのプッシュ通知。設計判断 252）を使うとき true にする。署名の鍵を入れる秘密 vapid-private-key を作り、日次バッチ・メッセージの通知・画面に渡す（値は手で入れる。値を入れるまで画面とバッチが起動できないので、docs/deployment.md の順に進める）"
  type        = bool
  default     = false
}

variable "google_play_enabled" {
  description = "アプリ（Android）の有料会員を Google Play の定期購入で売るか（設計判断 106）。true にすると秘密 google-play-service-account を作って画面に渡す（値は手で入れる）。先に Play Console で定期購入の商品とサービスアカウントを用意する（docs/deployment.md）"
  type        = bool
  default     = false
}

variable "separate_supabase_secret_keys" {
  description = "ワーカーと日次バッチ、毎晩のバックアップに、画面とは別の Supabase の secret キーを使う（設計判断 152）。先に秘密 supabase-secret-key-worker と supabase-secret-key-backup に値を入れてから true にする（docs/deployment.md の 3.2）"
  type        = bool
  default     = false
}

variable "google_play_product_id" {
  description = "Google Play の定期購入の商品の ID（Play Console で作る。秘密ではない）"
  type        = string
  default     = "sakini_membership"
}

variable "batch_concurrency" {
  description = "日次バッチで同時に走らせる会話の数"
  type        = number
  default     = 4
}

variable "batch_agent_thinking" {
  description = "日次バッチの AI どうしの発言で考える量（Haiku 5.5 の adaptive thinking の effort。設計判断 219・222）。high＝今の本番（評価で、人物像にない事実を話した発言が 17.6% から 9.7% に減り、費用は約1.1倍。オーナーの判断で、厳密さと会話ののりの間をとった）。xhigh（2026-12-08〜10 の本番）は作り話がいちばん少ない（1.6%）が、「本人に聞いてみます」の保留が増え、1晩の時間は約3倍・費用は約2.1倍だった。考えずに返す以前の設定に戻すときは off。ワーカーの常駐のサービス（サンプル会話。画面がワーカーを待つのは60秒まで）には渡さない。max は1晩が長すぎるので選べない"
  type        = string
  default     = "high"

  validation {
    condition     = contains(["off", "low", "medium", "high", "xhigh"], var.batch_agent_thinking)
    error_message = "batch_agent_thinking は off・low・medium・high・xhigh のどれかにしてください。"
  }
}

variable "batch_schedule" {
  description = "日次バッチを動かす時刻（EventBridge Scheduler の cron。日本時間）。その日の AI どうしの発言を6時から翌1時までに見せるため、毎晩1時（設計判断 197）"
  type        = string
  default     = "cron(0 1 * * ? *)"
}

variable "batch_cron" {
  description = "日次バッチの時刻（Sentry Crons の見張り用。日本時間の crontab。batch_schedule と同じ時刻にする）"
  type        = string
  default     = "0 1 * * *"
}

variable "enable_backup" {
  description = "毎晩のバックアップ（DB の中身と承認済みの写真を S3 に写す。設計判断 88）"
  type        = bool
  default     = true
}

variable "backup_schedule" {
  description = "毎晩のバックアップの時刻（EventBridge Scheduler の cron。日本時間）"
  type        = string
  default     = "cron(0 4 * * ? *)"
}

variable "backup_cron" {
  description = "毎晩のバックアップの時刻（Sentry Crons の見張り用。日本時間の crontab。backup_schedule と同じ時刻にする）"
  type        = string
  default     = "0 4 * * *"
}

variable "backup_retention_days" {
  description = "写しを残す日数（退会した人のデータも、この日数のあいだは写しに残る。プライバシーポリシーの記載と合わせる）"
  type        = number
  default     = 30
}

variable "enable_age_checks" {
  description = "年齢確認の機械の確認（Rekognition と Bedrock の Claude。設計判断 174）を定期に動かす。β版の間は結果を運営の画面に出すだけ。動かす前に docs/deployment.md の準備を済ませる"
  type        = bool
  default     = false
}

variable "age_checks_schedule" {
  description = "年齢確認の機械の確認を動かす間隔（EventBridge Scheduler の式）。審査待ちのうち、まだ確かめていない申請を確かめる"
  type        = string
  default     = "rate(30 minutes)"
}

variable "age_check_model" {
  description = "書類の読み取りと手の形の見分けに使う Claude（Amazon Bedrock の ID）。接頭辞（global. など）のない ID は、東京の中だけで動く"
  type        = string
  default     = "anthropic.claude-haiku-5-5"
}

variable "age_check_face_similarity" {
  description = "自撮りと書類の顔の似ている度合い（Rekognition の CompareFaces。0〜100）の基準。これ未満は運営の目視へ"
  type        = number
  default     = 95

  validation {
    condition     = var.age_check_face_similarity >= 0 && var.age_check_face_similarity <= 100
    error_message = "顔の似ている度合いの基準は 0〜100 で指定する"
  }
}

variable "enable_face_matching" {
  description = "年齢確認の自撮りの顔の数値で、同じ人の二重登録を見つける（Rekognition のコレクション。設計判断 189）。年齢確認のタスクの中で、機械の確認より先に動く（機械の確認を止めたままでも動かせる）。動かす前に docs/deployment.md の準備を済ませる。false に戻すと、コレクション（顔の数値のすべて）を消す"
  type        = bool
  default     = false
}

variable "face_match_similarity" {
  description = "似ている顔として審査の画面に出す、似ている度合い（Rekognition の SearchFacesByImage。0〜100）の下限"
  type        = number
  default     = 90

  validation {
    condition     = var.face_match_similarity >= 0 && var.face_match_similarity <= 100
    error_message = "似ている度合いの下限は 0〜100 で指定する"
  }
}

variable "mail_operator_to" {
  description = "問い合わせ・通報・トークン上限の通知を受ける運営の宛先"
  type        = string
}

variable "enable_alerts" {
  description = "運営への通知（SNS のメール、CloudWatch のアラーム、夜のバッチの失敗、GuardDuty の重い検出、月の予算）を作る"
  type        = bool
  default     = true
}

variable "alert_email" {
  description = "異常と費用の通知の宛先（空なら mail_operator_to）。SNS の確認メールのリンクを開くと届くようになる"
  type        = string
  default     = ""
}

variable "alert_5xx_threshold" {
  description = "5分間の 5xx がこの回数以上になったら知らせる（画面とロードバランサーのそれぞれ）"
  type        = number
  default     = 10
}

variable "monthly_budget_usd" {
  description = "月の予算（ドル）。実際の費用が8割を超えたときと、月末に超えそうなときにメールする。0 なら作らない"
  type        = number
  default     = 200
}

variable "stripe_price_id" {
  description = "有料会員（月額）の Stripe の Price の ID（秘密ではない）"
  type        = string
  default     = ""
}

variable "stripe_price_id_3_months" {
  description = "有料会員の3か月のプランの Stripe の Price の ID（秘密ではない。設計判断 131）。空なら申し込みの画面に出さない"
  type        = string
  default     = ""
}

variable "stripe_price_id_6_months" {
  description = "有料会員の6か月のプランの Stripe の Price の ID（秘密ではない。設計判断 131）。空なら申し込みの画面に出さない"
  type        = string
  default     = ""
}

variable "stripe_price_id_12_months" {
  description = "有料会員の12か月のプランの Stripe の Price の ID（秘密ではない。設計判断 131）。空なら申し込みの画面に出さない"
  type        = string
  default     = ""
}

variable "worker_sentry_dsn" {
  description = "ワーカーの Sentry の DSN（公開されても問題ない値。空なら送らない）"
  type        = string
  default     = ""
}

# ---------------------------------------------------------------- 入口（WAF・ロードバランサー）

variable "waf_rate_limit" {
  description = "同じ IP から5分間に受ける上限（超えたら止める）。携帯回線は多くの人が同じ IP を使うので、低くしすぎない"
  type        = number
  default     = 3000
}

variable "waf_log_all_requests" {
  description = "WAF のログに、通したアクセスも残す（既定は、止めたものと数えたものだけ）"
  type        = bool
  default     = false
}

variable "admin_allowed_countries" {
  description = "管理画面（/admin・/api/admin・/operator）を開ける国（ISO 3166-1 の2文字。設計判断 150）。空にすると国では絞らない"
  type        = list(string)
  default     = ["JP"]

  validation {
    condition     = alltrue([for code in var.admin_allowed_countries : can(regex("^[A-Z]{2}$", code))])
    error_message = "国は ISO 3166-1 の2文字の大文字で書く（例：JP）。"
  }
}

variable "admin_allowed_cidrs" {
  description = "管理画面を開ける IPv4 の範囲（例：203.0.113.10/32。設計判断 150）。空にすると IP では絞らない。オーナーの家などの IP なので、terraform.tfvars にだけ書き、コミットしない"
  type        = list(string)
  default     = []

  validation {
    # ロードバランサーは IPv4 だけで受ける。cidrnetmask は IPv4 の範囲でないと失敗する
    condition     = alltrue([for cidr in var.admin_allowed_cidrs : can(cidrnetmask(cidr))])
    error_message = "IPv4 の範囲で書く（例：203.0.113.10/32）。"
  }
}

variable "alb_idle_timeout" {
  description = "ロードバランサーが応答を待つ秒数。管理画面のサービスの段階の切り替え（お知らせのメール、最大300秒）に合わせる"
  type        = number
  default     = 300
}

# ---------------------------------------------------------------- メール（Amazon SES）

variable "dmarc_record" {
  description = "_dmarc の TXT レコード（空なら作らない）。まずは p=none で様子を見る"
  type        = string
  default     = "v=DMARC1; p=none;"
}

variable "google_site_verification" {
  description = "Google Search Console の「ドメイン」のプロパティの所有権を確かめる TXT の値（google-site-verification=…。空なら作らない。設計判断 120）"
  type        = string
  default     = ""

  validation {
    condition     = var.google_site_verification == "" || can(regex("^google-site-verification=\\S+$", var.google_site_verification))
    error_message = "Search Console の確認の画面に出る、google-site-verification= で始まる値をそのまま入れてください。"
  }
}

variable "ses_tls_policy" {
  description = "受け取る側のメールサーバーとの TLS（OPTIONAL か REQUIRE。REQUIRE は TLS に対応しない宛先に届かなくなる）"
  type        = string
  default     = "OPTIONAL"
}

# ---------------------------------------------------------------- 見張り

variable "enable_guardduty" {
  description = "GuardDuty（怪しい動きの検知）を有効にする。組織で一括して有効にしているなら false"
  type        = bool
  default     = true
}

variable "enable_cloudtrail" {
  description = "CloudTrail の記録を S3 に残す（操作の記録。組織で一括して残しているなら false）"
  type        = bool
  default     = true
}

# ---------------------------------------------------------------- GitHub Actions からのデプロイ

variable "create_github_oidc_provider" {
  description = "GitHub Actions の OIDC の発行元を作る（このアカウントにもうあるなら false）"
  type        = bool
  default     = true
}

variable "github_oidc_subject" {
  description = "デプロイを許す GitHub のトークンの subject（このリポジトリの main ブランチだけ。番号つきの形は evals の README を参照）"
  type        = string
  default     = "repo:shunshun0904@25298659/sakini@1468711743:ref:refs/heads/main"
}

variable "github_deploy_workflow_ref" {
  description = "デプロイを許すワークフロー（トークンの job_workflow_ref。main の deploy-aws.yml だけ。ファイルの名前を変えたらここも変える。設計判断 231）"
  type        = string
  default     = "shunshun0904/sakini/.github/workflows/deploy-aws.yml@refs/heads/main"

  validation {
    condition     = can(regex("^[^/]+/[^/]+/\\.github/workflows/[^/@]+\\.ya?ml@refs/heads/main$", var.github_deploy_workflow_ref))
    error_message = "github_deploy_workflow_ref は「持ち主/リポジトリ/.github/workflows/ファイル名.yml@refs/heads/main」の形にしてください（main のワークフローだけ）。"
  }
}
