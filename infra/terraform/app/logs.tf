resource "aws_cloudwatch_log_group" "app" {
  for_each          = toset(["web", "worker", "batch", "service-connect"])
  name              = "/${var.project}/${var.environment}/${each.key}"
  retention_in_days = var.log_retention_days
}
