output "site_url" {
  description = "画面の URL"
  value       = local.site_url
}

output "load_balancer_dns_name" {
  description = "ロードバランサーの DNS 名（ドメインの A レコードはここへ向く）"
  value       = aws_lb.web.dns_name
}

output "ecr_repositories" {
  description = "イメージを載せる場所（GitHub の変数 ECR_WEB_REPOSITORY・ECR_WORKER_REPOSITORY。migrate は MIGRATE_TASK に入る）"
  value       = { for key, repo in aws_ecr_repository.app : key => repo.repository_url }
}

output "ecs_cluster" {
  description = "ECS のクラスターの名前（GitHub の変数 ECS_CLUSTER）"
  value       = aws_ecs_cluster.main.name
}

output "ecs_services" {
  description = "ECS のサービスの名前"
  value       = { web = aws_ecs_service.web.name, worker = aws_ecs_service.worker.name }
}

output "batch_task_definition_family" {
  description = "日次バッチのタスク定義（手で動かすときに使う）"
  value       = aws_ecs_task_definition.batch.family
}

output "batch_network" {
  description = "日次バッチを手で動かすときのサブネットとセキュリティグループ"
  value = {
    subnets         = aws_subnet.private[*].id
    security_groups = [aws_security_group.batch.id]
  }
}

output "backup" {
  description = "毎晩のバックアップの写しの置き場と、手で動かすとき（写す・戻す）のタスク定義・ネットワーク"
  value = var.enable_backup ? {
    bucket          = aws_s3_bucket.backup[0].id
    task_definition = aws_ecs_task_definition.backup[0].family
    subnets         = aws_subnet.private[*].id
    security_groups = [aws_security_group.backup[0].id]
  } : null
}

output "migrate_task" {
  description = "デプロイの前にマイグレーションを当てるタスク（設計判断 199）。terraform output -raw migrate_task の値を、そのまま GitHub の変数 MIGRATE_TASK に入れる"
  value = jsonencode({
    repository        = aws_ecr_repository.app["migrate"].repository_url
    cluster           = aws_ecs_cluster.main.name
    task_definition   = aws_ecs_task_definition.migrate.family
    container         = local.migrate_container
    log_group         = aws_cloudwatch_log_group.app["migrate"].name
    log_stream_prefix = local.migrate_log_stream_prefix
    network_configuration = {
      awsvpcConfiguration = {
        subnets        = aws_subnet.private[*].id
        securityGroups = [aws_security_group.migrate.id]
        assignPublicIp = "DISABLED"
      }
    }
  })
}

output "github_deploy_role_arn" {
  description = "GitHub Actions のデプロイが使うロール（GitHub の変数 AWS_DEPLOY_ROLE_ARN）"
  value       = aws_iam_role.github_deploy.arn
}

output "secret_names" {
  description = "値を入れる Secrets Manager の名前"
  value       = { for key, secret in aws_secretsmanager_secret.app : key => secret.name }
}

output "nat_public_ips" {
  description = "外への通信の送信元の IP（相手側で許可の一覧を作るときに使う）"
  value       = aws_eip.nat[*].public_ip
}

output "ses_smtp_endpoint" {
  description = "SES の SMTP のホスト（MAIL_SMTP_URL と Supabase の SMTP 設定に使う）"
  value       = "email-smtp.${var.region}.amazonaws.com"
}

output "alerts_topic_arn" {
  description = "運営への通知の SNS トピック（確認メールのリンクを開くと届くようになる）"
  value       = local.alerts_topic
}

output "corporate_url" {
  description = "企業サイトの URL（設計判断 181。corporate_domain が空なら null）"
  value       = local.corporate_enabled ? "https://${var.corporate_domain}" : null
}
