# ECS のタスクは、それぞれが要る秘密だけを読める。タスクそのもの（アプリ）には AWS の権限を持たせない
# （タスクのロールを付けない。ECS Exec を許すときだけ付ける）。
# 例外は毎晩のバックアップで、写しの置き場（S3）に読み書きするロールを持つ（backup.tf）。
# 年齢確認の機械の確認も、Rekognition と Bedrock を呼ぶロールを持つ（age_check.tf。設計判断 174）

data "aws_iam_policy_document" "ecs_tasks_assume" {
  statement {
    actions = ["sts:AssumeRole"]
    principals {
      type        = "Service"
      identifiers = ["ecs-tasks.amazonaws.com"]
    }
    condition {
      test     = "StringEquals"
      variable = "aws:SourceAccount"
      values   = [local.account_id]
    }
  }
}

locals {
  # 実行のロールごとに読ませる秘密
  execution_secrets = merge({
    # Expo のアクセストークン（設計判断 102・178）と Google Play の API の鍵（設計判断 106）は、作ったときだけ
    # Supabase の secret キーは、部品ごとの鍵だけを読める（ecs.tf の supabase_secret_key_of。設計判断 152）
    web = concat(
      [local.supabase_secret_key_of.web, "worker_shared_secret", "mail_smtp_url", "stripe_secret_key", "stripe_webhook_secret", "account_signal_secret"],
      var.expo_access_token_enabled ? ["expo_access_token"] : [],
      var.web_push_enabled ? ["vapid_private_key"] : [],
      var.google_play_enabled ? ["google_play_service_account"] : [],
    )
    # ワーカーの内部API と日次バッチは同じロール（Stripe のキーは読めない）。
    # Expo のアクセストークン（設計判断 102）と Google Play の API の鍵（設計判断 106）は、作ったときだけ
    worker = concat(
      [local.supabase_secret_key_of.worker, "worker_shared_secret", "anthropic_api_key", "mail_smtp_url"],
      var.expo_access_token_enabled ? ["expo_access_token"] : [],
      var.web_push_enabled ? ["vapid_private_key"] : [],
      var.google_play_enabled ? ["google_play_service_account"] : [],
    )
    # 毎晩のバックアップ（DB の接続先を読めるのは、こことマイグレーションだけ）
    backup = [
      local.supabase_secret_key_of.backup,
      "database_url",
    ]
    # デプロイの前のマイグレーション（migrate.tf。設計判断 199）。DB の接続先だけを読む
    migrate = ["database_url"]
    }, local.age_check_task ? {
    # 年齢確認の機械の確認と顔の照らし合わせ（設計判断 174・189）。ワーカーと同じ Supabase の鍵だけを読む
    age_check = [local.supabase_secret_key_of.worker]
  } : {})
}

resource "aws_iam_role" "execution" {
  for_each           = local.execution_secrets
  name               = "${local.name}-${each.key}-execution"
  assume_role_policy = data.aws_iam_policy_document.ecs_tasks_assume.json
}

resource "aws_iam_role_policy_attachment" "execution" {
  for_each   = aws_iam_role.execution
  role       = each.value.name
  policy_arn = "arn:${local.partition}:iam::aws:policy/service-role/AmazonECSTaskExecutionRolePolicy"
}

data "aws_iam_policy_document" "execution_secrets" {
  for_each = local.execution_secrets
  statement {
    actions   = ["secretsmanager:GetSecretValue"]
    resources = [for key in each.value : aws_secretsmanager_secret.app[key].arn]
  }
}

resource "aws_iam_role_policy" "execution_secrets" {
  for_each = local.execution_secrets
  name     = "read-secrets"
  role     = aws_iam_role.execution[each.key].id
  policy   = data.aws_iam_policy_document.execution_secrets[each.key].json
}

# ECS Exec を許すときだけ、タスクのロールを付ける（Systems Manager でコンテナに入るための最小の権限）
resource "aws_iam_role" "task_exec" {
  count              = var.enable_ecs_exec ? 1 : 0
  name               = "${local.name}-task-exec"
  assume_role_policy = data.aws_iam_policy_document.ecs_tasks_assume.json
}

data "aws_iam_policy_document" "task_exec" {
  statement {
    actions = [
      "ssmmessages:CreateControlChannel",
      "ssmmessages:CreateDataChannel",
      "ssmmessages:OpenControlChannel",
      "ssmmessages:OpenDataChannel",
    ]
    resources = ["*"]
  }
}

resource "aws_iam_role_policy" "task_exec" {
  count  = var.enable_ecs_exec ? 1 : 0
  name   = "ecs-exec"
  role   = aws_iam_role.task_exec[0].id
  policy = data.aws_iam_policy_document.task_exec.json
}

locals {
  task_role_arn = var.enable_ecs_exec ? aws_iam_role.task_exec[0].arn : null
}
