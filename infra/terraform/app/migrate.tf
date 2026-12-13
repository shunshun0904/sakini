# デプロイのたびに、本番の DB にマイグレーションを当てるタスク（設計判断 199）。
# GitHub Actions のデプロイ（.github/workflows/deploy-aws.yml）が、画面とワーカーを入れ替える前に1回だけ動かし、
# 失敗したら入れ替えない。イメージは infra/migrate/Dockerfile（Supabase CLI と supabase/ のマイグレーション）。
# DB の接続先（Session pooler。パスワード入り）を読めるのは、このタスクと毎晩のバックアップだけ。
# 外へは NAT から出るので、Supabase の Network Restrictions を NAT の IP だけにしたまま当てられる（設計判断 108）

locals {
  # デプロイのワークフローは、ログを「<ストリームの頭>/<コンテナの名前>/<タスクの ID>」から読む（outputs.tf の migrate_task）
  migrate_container         = "migrate"
  migrate_log_stream_prefix = "migrate"
}

resource "aws_ecs_task_definition" "migrate" {
  family                   = local.task_family.migrate
  requires_compatibilities = ["FARGATE"]
  network_mode             = "awsvpc"
  cpu                      = 256
  memory                   = 512
  execution_role_arn       = aws_iam_role.execution["migrate"].arn
  # タスクのロールは付けない（AWS の権限を持たない。ECS Exec も使わない）

  runtime_platform {
    operating_system_family = "LINUX"
    cpu_architecture        = "X86_64"
  }

  # 根は読み取り専用で、CLI の設定と一時ファイルは /tmp に書く（設計判断 149）。ECS Exec を使わないので、
  # enable_ecs_exec を true にしても読み取り専用のまま
  volume {
    name = "tmp"
  }

  container_definitions = jsonencode([{
    name                   = local.migrate_container
    image                  = local.image["migrate"]
    essential              = true
    readonlyRootFilesystem = true
    mountPoints            = local.tmp_mount_points
    secrets                = [{ name = "DATABASE_URL", valueFrom = local.secret_refs.DATABASE_URL }]
    logConfiguration = {
      logDriver = "awslogs"
      options = {
        awslogs-group         = aws_cloudwatch_log_group.app["migrate"].name
        awslogs-region        = var.region
        awslogs-stream-prefix = local.migrate_log_stream_prefix
      }
    }
  }])
}

# 受ける通信はなし。外へは HTTPS（ECR からイメージを取る・Secrets Manager・CloudWatch Logs）と、
# Supabase の DB の接続プーラー（Session pooler。5432）だけ
resource "aws_security_group" "migrate" {
  name        = "${local.name}-migrate"
  description = "Database migration tasks run by deploys (no inbound)"
  vpc_id      = aws_vpc.main.id
  tags        = { Name = "${local.name}-migrate" }
}

resource "aws_vpc_security_group_egress_rule" "migrate_https" {
  security_group_id = aws_security_group.migrate.id
  description       = "HTTPS to ECR, Secrets Manager and CloudWatch Logs"
  cidr_ipv4         = "0.0.0.0/0"
  from_port         = 443
  to_port           = 443
  ip_protocol       = "tcp"
}

resource "aws_vpc_security_group_egress_rule" "migrate_postgres" {
  security_group_id = aws_security_group.migrate.id
  description       = "PostgreSQL to the Supabase connection pooler (session mode)"
  cidr_ipv4         = "0.0.0.0/0"
  from_port         = 5432
  to_port           = 5432
  ip_protocol       = "tcp"
}

# マイグレーションが失敗した（0 以外で終わった、または始まらなかった）ら、運営に知らせる。
# デプロイはそこで止まり、画面とワーカーは前の版のまま動く
resource "aws_cloudwatch_event_rule" "migrate_failed" {
  count       = var.enable_alerts ? 1 : 0
  name        = "${local.name}-migrate-failed"
  description = "The database migration task stopped with a non-zero exit code or failed to start"
  event_pattern = jsonencode({
    source        = ["aws.ecs"]
    "detail-type" = ["ECS Task State Change"]
    detail = {
      clusterArn        = [aws_ecs_cluster.main.arn]
      lastStatus        = ["STOPPED"]
      taskDefinitionArn = [{ prefix = "arn:${local.partition}:ecs:${var.region}:${local.account_id}:task-definition/${aws_ecs_task_definition.migrate.family}:" }]
      "$or" = [
        { containers = { exitCode = [{ "anything-but" = 0 }] } },
        { stopCode = ["TaskFailedToStart"] },
      ]
    }
  })
}

resource "aws_cloudwatch_event_target" "migrate_failed" {
  count = var.enable_alerts ? 1 : 0
  rule  = aws_cloudwatch_event_rule.migrate_failed[0].name
  arn   = aws_sns_topic.alerts[0].arn

  input_transformer {
    input_paths = {
      at     = "$.time"
      reason = "$.detail.stoppedReason"
      task   = "$.detail.taskArn"
    }
    input_template = "\"[Sakini] 本番の DB へのマイグレーションが失敗しました。デプロイは止まり、画面とワーカーは前の版のままです。時刻（UTC）: <at> / 理由: <reason> / タスク: <task> / ログ: CloudWatch Logs の ${aws_cloudwatch_log_group.app["migrate"].name} と、GitHub Actions の Deploy to AWS\""
  }
}
