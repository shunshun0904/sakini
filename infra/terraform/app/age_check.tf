# 年齢確認の機械の確認（設計判断 174）：審査待ちの年齢確認を、Claude（Amazon Bedrock の東京。書類の名称・発行者・
# 生年月日と、自撮りの手の形）と Amazon Rekognition（自撮りの顔と書類の顔の照合）で確かめ、結果を DB に残す
# （apps/worker/src/sakini_worker/age_check）。β版の間は影の運用：結果を運営の画面に出すだけで、承認・却下は目視。
# AWS の AI の権限を持つのは、このタスクだけ（ほかのタスクにはロールを付けない。iam.tf）。
# 既定は止めておく。動かす前に docs/deployment.md の「年齢確認の機械の確認」の準備（AI サービスの学習に使わせない設定・
# Bedrock の Claude の利用の申し込み・プライバシーポリシーの改定・マイグレーション）を済ませる
#
# 同じタスクの中で、機械の確認より先に、自撮りの顔の数値で同じ人の二重登録を見つける（設計判断 189。
# enable_face_matching）。機械の確認を止めたままでも、こちらだけを動かせる（その間は Bedrock の権限を付けない）

locals {
  # 機械の確認か顔の照らし合わせのどちらかを有効にしたら、年齢確認のタスクを作る
  age_check_task = var.enable_age_checks || var.enable_face_matching
  age_check_environment = merge(local.worker_environment, {
    AGE_CHECK_ENABLED         = tostring(var.enable_age_checks)
    AGE_CHECK_AWS_REGION      = var.region
    AGE_CHECK_MODEL           = var.age_check_model
    AGE_CHECK_FACE_SIMILARITY = tostring(var.age_check_face_similarity)
    # 空の間は、顔の照らし合わせをしない
    FACE_MATCH_COLLECTION = var.enable_face_matching ? aws_rekognition_collection.faces[0].collection_id : ""
    FACE_MATCH_SIMILARITY = tostring(var.face_match_similarity)
  })
  # 読むのは Supabase の DB 関数と、書類と自撮りの画像だけ（Claude の API キーやメールの鍵は渡さない）
  age_check_secrets = ["SUPABASE_SECRET_KEY"]
}

# ---------------------------------------------------------------- 顔のコレクション（設計判断 189）

# 年齢確認の自撮りの顔の数値（顔の画像に戻せない特徴の数値）を入れる。画像は入れない。顔の外部の ID は申請の ID。
# 却下した申請・ふつうに退会した人の顔は、DB の順番待ちからタスクが消す。利用を止めた人の顔は、退会のあとも残す。
# enable_face_matching を false にすると、このコレクション（利用を止めた人の分を含む、顔の数値のすべて）を消す
resource "aws_rekognition_collection" "faces" {
  count         = var.enable_face_matching ? 1 : 0
  collection_id = "${local.name}-faces"
}

# ---------------------------------------------------------------- タスクのロール

resource "aws_iam_role" "age_check_task" {
  count              = local.age_check_task ? 1 : 0
  name               = "${local.name}-age-check-task"
  assume_role_policy = data.aws_iam_policy_document.ecs_tasks_assume.json
}

# どれも画像を要求の中で渡す（S3 には置かない）。Rekognition の顔の検出と照合は、決まった資源を指定できない
# 操作なので、資源は「*」にして、東京（var.region）の外では使えないようにする。機械の確認を有効にしたときだけ
data "aws_iam_policy_document" "age_check_task" {
  count = local.age_check_task ? 1 : 0

  dynamic "statement" {
    for_each = var.enable_age_checks ? ["DetectAndCompareFaces"] : []
    content {
      sid       = statement.value
      actions   = ["rekognition:DetectFaces", "rekognition:CompareFaces"]
      resources = ["*"]
      condition {
        test     = "StringEquals"
        variable = "aws:RequestedRegion"
        values   = [var.region]
      }
    }
  }

  # Claude in Amazon Bedrock（bedrock-mantle の Messages API）を、タスクのロールの署名で呼ぶ
  dynamic "statement" {
    for_each = var.enable_age_checks ? ["ReadWithClaude"] : []
    content {
      sid       = statement.value
      actions   = ["bedrock-mantle:CreateInference"]
      resources = ["*"]
      condition {
        test     = "StringEquals"
        variable = "aws:RequestedRegion"
        values   = [var.region]
      }
    }
  }

  # 顔の照らし合わせ（設計判断 189）：決めたコレクション（東京）だけで、似ている顔を探す・登録する・消す・
  # 登録の途中で止まった顔を一覧から探す。ほかのコレクションの作成・削除はできない
  dynamic "statement" {
    for_each = var.enable_face_matching ? ["MatchFacesInCollection"] : []
    content {
      sid = statement.value
      actions = [
        "rekognition:SearchFacesByImage",
        "rekognition:IndexFaces",
        "rekognition:DeleteFaces",
        "rekognition:ListFaces",
      ]
      resources = [aws_rekognition_collection.faces[0].arn]
    }
  }
}

resource "aws_iam_role_policy" "age_check_task" {
  count  = local.age_check_task ? 1 : 0
  name   = "check-age-verifications"
  role   = aws_iam_role.age_check_task[0].id
  policy = data.aws_iam_policy_document.age_check_task[0].json
}

# ---------------------------------------------------------------- タスク

resource "aws_ecs_task_definition" "age_check" {
  count                    = local.age_check_task ? 1 : 0
  family                   = local.task_family.age_check
  requires_compatibilities = ["FARGATE"]
  network_mode             = "awsvpc"
  # 画像はメモリの中だけで扱う（ファイルに書かない）。大きすぎる画像は広げる前にはじく（images.py の MAX_PIXELS）
  cpu                = 256
  memory             = 1024
  execution_role_arn = aws_iam_role.execution["age_check"].arn
  task_role_arn      = aws_iam_role.age_check_task[0].arn

  runtime_platform {
    operating_system_family = "LINUX"
    cpu_architecture        = "X86_64"
  }

  # 根は読み取り専用（設計判断 149）。書く物はないが、ほかのタスクとそろえて /tmp だけを書けるようにする
  volume {
    name = "tmp"
  }

  container_definitions = jsonencode([{
    name                   = "age-check"
    image                  = local.image["worker"]
    essential              = true
    command                = ["python", "-m", "sakini_worker.age_check"]
    readonlyRootFilesystem = local.readonly_root_filesystem
    mountPoints            = local.tmp_mount_points
    environment            = [for key, value in local.age_check_environment : { name = key, value = value }]
    secrets                = [for key in local.age_check_secrets : { name = key, valueFrom = local.task_secret_refs.worker[key] }]
    logConfiguration = {
      logDriver = "awslogs"
      options = {
        awslogs-group         = aws_cloudwatch_log_group.app["batch"].name
        awslogs-region        = var.region
        awslogs-stream-prefix = "age-check"
      }
    }
  }])
}

# 受ける通信はなし。外へは HTTPS（Supabase の API・Bedrock・Rekognition・Sentry）だけ
resource "aws_security_group" "age_check" {
  count       = local.age_check_task ? 1 : 0
  name        = "${local.name}-age-check"
  description = "Age verification check tasks (no inbound)"
  vpc_id      = aws_vpc.main.id
  tags        = { Name = "${local.name}-age-check" }
}

resource "aws_vpc_security_group_egress_rule" "age_check_https" {
  count             = local.age_check_task ? 1 : 0
  security_group_id = aws_security_group.age_check[0].id
  description       = "HTTPS to the Supabase APIs, Amazon Bedrock, Amazon Rekognition and Sentry"
  cidr_ipv4         = "0.0.0.0/0"
  from_port         = 443
  to_port           = 443
  ip_protocol       = "tcp"
}

# ---------------------------------------------------------------- 予定

# 失敗したら alerts.tf の「定期のタスクの失敗」で運営に知らせる（確かめられなかった申請は、次の回で確かめる）
resource "aws_scheduler_schedule" "age_checks" {
  count                        = local.age_check_task ? 1 : 0
  name                         = "${local.name}-age-checks"
  description                  = "Check pending age verifications with Rekognition and Claude on Bedrock (python -m sakini_worker.age_check)"
  schedule_expression          = var.age_checks_schedule
  schedule_expression_timezone = "Asia/Tokyo"

  flexible_time_window {
    mode = "OFF"
  }

  target {
    arn      = aws_ecs_cluster.main.arn
    role_arn = aws_iam_role.scheduler.arn

    ecs_parameters {
      task_definition_arn = aws_ecs_task_definition.age_check[0].arn
      launch_type         = "FARGATE"
      task_count          = 1

      network_configuration {
        subnets          = aws_subnet.private[*].id
        security_groups  = [aws_security_group.age_check[0].id]
        assign_public_ip = false
      }
    }

    retry_policy {
      maximum_retry_attempts       = 0
      maximum_event_age_in_seconds = 300
    }
  }
}
