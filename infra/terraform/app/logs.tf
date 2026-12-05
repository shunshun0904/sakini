resource "aws_cloudwatch_log_group" "app" {
  # migrate はデプロイの前のマイグレーション（migrate.tf）。デプロイのロールが読めるのは、このログだけ
  for_each          = toset(["web", "worker", "batch", "service-connect", "migrate"])
  name              = "/${var.project}/${var.environment}/${each.key}"
  retention_in_days = var.log_retention_days
}
