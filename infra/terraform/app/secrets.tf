# 秘密の値の入れ物（Secrets Manager）。値は Terraform では入れない（状態ファイルに秘密を残さない）。
# 作った後に、docs/deployment.md の手順で aws secretsmanager put-secret-value を使って入れる

locals {
  required_secrets = {
    supabase_secret_key = "Supabase の secret キー（画面用。分けるまでは、ワーカー・日次バッチ・バックアップも使う）"
    # 部品ごとに別の secret キーにして、画面から漏れたら画面の鍵だけを止められるようにする（設計判断 152）。
    # 値を入れてから var.separate_supabase_secret_keys を true にする
    supabase_secret_key_worker = "Supabase の secret キー（ワーカーの内部API と日次バッチ用。設計判断 152）"
    supabase_secret_key_backup = "Supabase の secret キー（毎晩のバックアップ用。設計判断 152）"
    worker_shared_secret       = "画面からワーカーの内部API を呼ぶときの共有シークレット"
    anthropic_api_key          = "Claude API のキー"
    mail_smtp_url              = "SES の SMTP の接続先（smtps://ユーザー名:パスワード@ホスト:465）"
    stripe_secret_key          = "Stripe のシークレットキー"
    stripe_webhook_secret      = "Stripe の Webhook の署名シークレット"
    database_url               = "Supabase の DB の接続先（Session pooler。パスワード入り）。毎晩のバックアップと、デプロイの前のマイグレーション（設計判断 199）だけが使う"
    account_signal_secret      = "端末と通信元、年齢確認の氏名と生年月日を鍵付きのハッシュにする鍵（不正な複数アカウントと二重登録の検出。設計判断 100・188）"
  }
  # 使うときだけ作る秘密：Expo のアクセストークン（var.expo_access_token_enabled。設計判断 102）、
  # iPhone への通知の署名の鍵（var.web_push_enabled。設計判断 252）、
  # Google Play の API を使うサービスアカウントの鍵（var.google_play_enabled。設計判断 106）
  optional_secrets = merge(
    var.expo_access_token_enabled ? { expo_access_token = "Expo のプッシュ通知を送るときのアクセストークン" } : {},
    var.web_push_enabled ? { vapid_private_key = "iPhone への通知（Web のプッシュ通知）に署名する秘密鍵（設計判断 252）" } : {},
    var.google_play_enabled ? { google_play_service_account = "Google Play の API を使うサービスアカウントの鍵（JSON）" } : {},
  )

  secrets = merge(local.required_secrets, local.optional_secrets)
}

resource "aws_secretsmanager_secret" "app" {
  for_each                = local.secrets
  name                    = "${var.project}/${var.environment}/${replace(each.key, "_", "-")}"
  description             = each.value
  recovery_window_in_days = 7
}
