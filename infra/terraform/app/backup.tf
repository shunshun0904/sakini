# 毎晩のバックアップ（設計判断 88）：DB の中身と承認済みの写真を、このアカウント（東京）の S3 に写す。
# Supabase の毎日のバックアップ（Pro。7日分）には写真が入らず、プロジェクトを消すと一緒に消えるため。
# 年齢確認の書類と自撮り、審査前の写真は写さない（apps/worker/src/sakini_worker/backup.py）。
# 写しは自前の KMS の鍵で暗号化し、backup_retention_days（30日）で消える。読み出すたびに鍵を使うので、
# 誰がいつ写しを読んだかが CloudTrail に残る。タスクには版を消す権限を持たせない
# （写しを消しても、前の版が残す期間のあいだ残る）

locals {
  backup_bucket = "${local.name}-backup-${local.account_id}"

  # 夜のバッチと同じ環境変数に、写しの置き場を足す（APP_ENV=production の確かめもそのまま通る）
  backup_environment = merge(local.worker_environment, {
    BACKUP_TARGET = "s3://${local.backup_bucket}"
    BACKUP_CRON   = var.backup_cron
    AWS_REGION    = var.region
  })

  # DB の接続先（パスワード入り）を読めるのは、このタスクだけ
  backup_secrets = ["SUPABASE_SECRET_KEY", "DATABASE_URL"]
}

resource "aws_kms_key" "backup" {
  count                   = var.enable_backup ? 1 : 0
  description             = "Sakini nightly backups (database dump and profile photos)"
  enable_key_rotation     = true
  deletion_window_in_days = 30
}

resource "aws_kms_alias" "backup" {
  count         = var.enable_backup ? 1 : 0
  name          = "alias/${local.name}-backup"
  target_key_id = aws_kms_key.backup[0].key_id
}

resource "aws_s3_bucket" "backup" {
  count  = var.enable_backup ? 1 : 0
  bucket = local.backup_bucket
}

resource "aws_s3_bucket_ownership_controls" "backup" {
  count  = var.enable_backup ? 1 : 0
  bucket = aws_s3_bucket.backup[0].id
  rule {
    object_ownership = "BucketOwnerEnforced"
  }
}

resource "aws_s3_bucket_public_access_block" "backup" {
  count                   = var.enable_backup ? 1 : 0
  bucket                  = aws_s3_bucket.backup[0].id
  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}

resource "aws_s3_bucket_server_side_encryption_configuration" "backup" {
  count  = var.enable_backup ? 1 : 0
  bucket = aws_s3_bucket.backup[0].id
  rule {
    apply_server_side_encryption_by_default {
      sse_algorithm     = "aws:kms"
      kms_master_key_id = aws_kms_key.backup[0].arn
    }
    # 鍵の呼び出しをまとめて、KMS の費用を抑える
    bucket_key_enabled = true
  }
}

resource "aws_s3_bucket_versioning" "backup" {
  count  = var.enable_backup ? 1 : 0
  bucket = aws_s3_bucket.backup[0].id
  versioning_configuration {
    status = "Enabled"
  }
}

resource "aws_s3_bucket_lifecycle_configuration" "backup" {
  count  = var.enable_backup ? 1 : 0
  bucket = aws_s3_bucket.backup[0].id

  # DB の写し（db/<日付>/）は、作ってから backup_retention_days で消す
  rule {
    id     = "expire-database-dumps"
    status = "Enabled"
    filter {
      prefix = "db/"
    }
    expiration {
      days = var.backup_retention_days
    }
    noncurrent_version_expiration {
      noncurrent_days = 1
    }
  }

  # 写真の写しは、Supabase から消えた（退会・削除・非表示）次の晩に写しからも消し、
  # 前の版を backup_retention_days のあいだ残す
  rule {
    id     = "expire-deleted-photos"
    status = "Enabled"
    filter {
      prefix = "photos/"
    }
    noncurrent_version_expiration {
      noncurrent_days = var.backup_retention_days
    }
    expiration {
      expired_object_delete_marker = true
    }
  }

  rule {
    id     = "abort-incomplete-uploads"
    status = "Enabled"
    filter {}
    abort_incomplete_multipart_upload {
      days_after_initiation = 1
    }
  }

  depends_on = [aws_s3_bucket_versioning.backup]
}

data "aws_iam_policy_document" "backup_bucket" {
  count = var.enable_backup ? 1 : 0

  statement {
    sid     = "DenyInsecureTransport"
    effect  = "Deny"
    actions = ["s3:*"]
    resources = [
      aws_s3_bucket.backup[0].arn,
      "${aws_s3_bucket.backup[0].arn}/*",
    ]
    principals {
      type        = "*"
      identifiers = ["*"]
    }
    condition {
      test     = "Bool"
      variable = "aws:SecureTransport"
      values   = ["false"]
    }
  }
}

resource "aws_s3_bucket_policy" "backup" {
  count  = var.enable_backup ? 1 : 0
  bucket = aws_s3_bucket.backup[0].id
  policy = data.aws_iam_policy_document.backup_bucket[0].json

  depends_on = [aws_s3_bucket_public_access_block.backup]
}

# ---------------------------------------------------------------- タスク

# バックアップのタスクだけは、写しの置き場に読み書きする権限を持つ（ほかのタスクにはロールを付けない）。
# 読むのは、写しから戻すとき（python -m sakini_worker.backup restore）
resource "aws_iam_role" "backup_task" {
  count              = var.enable_backup ? 1 : 0
  name               = "${local.name}-backup-task"
  assume_role_policy = data.aws_iam_policy_document.ecs_tasks_assume.json
}

data "aws_iam_policy_document" "backup_task" {
  count = var.enable_backup ? 1 : 0

  statement {
    sid       = "ListBackups"
    actions   = ["s3:ListBucket"]
    resources = [aws_s3_bucket.backup[0].arn]
  }

  # 版を消す権限（s3:DeleteObjectVersion）は持たせない
  statement {
    sid       = "ReadWriteBackups"
    actions   = ["s3:GetObject", "s3:PutObject", "s3:DeleteObject", "s3:AbortMultipartUpload"]
    resources = ["${aws_s3_bucket.backup[0].arn}/*"]
  }

  statement {
    sid       = "UseBackupKey"
    actions   = ["kms:GenerateDataKey", "kms:Decrypt"]
    resources = [aws_kms_key.backup[0].arn]
  }
}

resource "aws_iam_role_policy" "backup_task" {
  count  = var.enable_backup ? 1 : 0
  name   = "write-backups"
  role   = aws_iam_role.backup_task[0].id
  policy = data.aws_iam_policy_document.backup_task[0].json
}

resource "aws_ecs_task_definition" "backup" {
  count                    = var.enable_backup ? 1 : 0
  family                   = local.task_family.backup
  requires_compatibilities = ["FARGATE"]
  network_mode             = "awsvpc"
  # 写真が増えて時間がかかるようになったら上げる（Sentry Crons が1時間で知らせる）
  cpu                = 256
  memory             = 512
  execution_role_arn = aws_iam_role.execution["backup"].arn
  task_role_arn      = aws_iam_role.backup_task[0].arn

  runtime_platform {
    operating_system_family = "LINUX"
    cpu_architecture        = "X86_64"
  }

  # 根は読み取り専用で、DB の写しの一時ファイルは /tmp に書く（設計判断 149。ecs.tf の readonly_root_filesystem）。
  # 一時的な保存領域は Fargate の既定で 20 GiB。DB の写しがそれに近づいたら ephemeral_storage で増やす
  volume {
    name = "tmp"
  }

  container_definitions = jsonencode([{
    name                   = "backup"
    image                  = local.image["worker"]
    essential              = true
    command                = ["python", "-m", "sakini_worker.backup"]
    readonlyRootFilesystem = local.readonly_root_filesystem
    mountPoints            = local.tmp_mount_points
    environment            = [for key, value in local.backup_environment : { name = key, value = value }]
    secrets                = [for key in local.backup_secrets : { name = key, valueFrom = local.task_secret_refs.backup[key] }]
    logConfiguration = {
      logDriver = "awslogs"
      options = {
        awslogs-group         = aws_cloudwatch_log_group.app["batch"].name
        awslogs-region        = var.region
        awslogs-stream-prefix = "backup"
      }
    }
  }])
}

# 受ける通信はなし。外へは HTTPS（Supabase の API・S3・Sentry）と、
# Supabase の DB の接続プーラー（Session pooler。5432）だけ
resource "aws_security_group" "backup" {
  count       = var.enable_backup ? 1 : 0
  name        = "${local.name}-backup"
  description = "Nightly backup tasks (no inbound)"
  vpc_id      = aws_vpc.main.id
  tags        = { Name = "${local.name}-backup" }
}

resource "aws_vpc_security_group_egress_rule" "backup_https" {
  count             = var.enable_backup ? 1 : 0
  security_group_id = aws_security_group.backup[0].id
  description       = "HTTPS to the Supabase APIs, S3, Sentry and AWS APIs"
  cidr_ipv4         = "0.0.0.0/0"
  from_port         = 443
  to_port           = 443
  ip_protocol       = "tcp"
}

resource "aws_vpc_security_group_egress_rule" "backup_postgres" {
  count             = var.enable_backup ? 1 : 0
  security_group_id = aws_security_group.backup[0].id
  description       = "PostgreSQL to the Supabase connection pooler (session mode)"
  cidr_ipv4         = "0.0.0.0/0"
  from_port         = 5432
  to_port           = 5432
  ip_protocol       = "tcp"
}
