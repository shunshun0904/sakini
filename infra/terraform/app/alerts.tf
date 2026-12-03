# 運営への通知：異常（画面の 5xx、画面やワーカーのタスクが動いていない、WAF が同じ IP からの多すぎるアクセスを止めた、
# 夜のバッチの失敗、GuardDuty の重い検出）と、費用（AWS Budgets）。宛先は alert_email（空なら mail_operator_to）。
# SNS のメールは、最初に届く確認メールのリンクを開くまで届かない（docs/deployment.md 3.3）。
# 通知に個人の情報は入らないので、トピックは暗号化しない（EventBridge や CloudWatch から送るには、
# AWS の管理する鍵ではなく自前の鍵が要るため）

locals {
  alert_email  = var.alert_email != "" ? var.alert_email : var.mail_operator_to
  alerts_topic = var.enable_alerts ? aws_sns_topic.alerts[0].arn : null
}

resource "aws_sns_topic" "alerts" {
  count = var.enable_alerts ? 1 : 0
  name  = "${local.name}-alerts"
}

data "aws_iam_policy_document" "alerts_topic" {
  count = var.enable_alerts ? 1 : 0

  statement {
    sid       = "AllowCloudWatchAlarms"
    actions   = ["sns:Publish"]
    resources = [aws_sns_topic.alerts[0].arn]
    principals {
      type        = "Service"
      identifiers = ["cloudwatch.amazonaws.com"]
    }
    condition {
      test     = "StringEquals"
      variable = "aws:SourceAccount"
      values   = [local.account_id]
    }
  }

  statement {
    sid       = "AllowEventBridgeRules"
    actions   = ["sns:Publish"]
    resources = [aws_sns_topic.alerts[0].arn]
    principals {
      type        = "Service"
      identifiers = ["events.amazonaws.com"]
    }
    condition {
      test     = "StringEquals"
      variable = "aws:SourceAccount"
      values   = [local.account_id]
    }
  }
}

resource "aws_sns_topic_policy" "alerts" {
  count  = var.enable_alerts ? 1 : 0
  arn    = aws_sns_topic.alerts[0].arn
  policy = data.aws_iam_policy_document.alerts_topic[0].json
}

resource "aws_sns_topic_subscription" "alerts_email" {
  count     = var.enable_alerts ? 1 : 0
  topic_arn = aws_sns_topic.alerts[0].arn
  protocol  = "email"
  endpoint  = local.alert_email
}

# ---------------------------------------------------------------- CloudWatch のアラーム

# 画面（Next.js）が 5xx を返している
resource "aws_cloudwatch_metric_alarm" "web_5xx" {
  count               = var.enable_alerts ? 1 : 0
  alarm_name          = "${local.name}-web-5xx"
  alarm_description   = "画面（Next.js）が5分間に${var.alert_5xx_threshold}回以上 5xx を返した。CloudWatch Logs の /${var.project}/${var.environment}/web を確かめる"
  namespace           = "AWS/ApplicationELB"
  metric_name         = "HTTPCode_Target_5XX_Count"
  dimensions          = { LoadBalancer = aws_lb.web.arn_suffix, TargetGroup = aws_lb_target_group.web.arn_suffix }
  statistic           = "Sum"
  period              = 300
  evaluation_periods  = 1
  threshold           = var.alert_5xx_threshold
  comparison_operator = "GreaterThanOrEqualToThreshold"
  treat_missing_data  = "notBreaching"
  alarm_actions       = [local.alerts_topic]
  ok_actions          = [local.alerts_topic]
}

# ロードバランサー自身の 5xx（動いている画面のタスクがないときの 502・503 など）
resource "aws_cloudwatch_metric_alarm" "lb_5xx" {
  count               = var.enable_alerts ? 1 : 0
  alarm_name          = "${local.name}-lb-5xx"
  alarm_description   = "ロードバランサーが5分間に${var.alert_5xx_threshold}回以上 5xx を返した（画面のタスクが応えていない）"
  namespace           = "AWS/ApplicationELB"
  metric_name         = "HTTPCode_ELB_5XX_Count"
  dimensions          = { LoadBalancer = aws_lb.web.arn_suffix }
  statistic           = "Sum"
  period              = 300
  evaluation_periods  = 1
  threshold           = var.alert_5xx_threshold
  comparison_operator = "GreaterThanOrEqualToThreshold"
  treat_missing_data  = "notBreaching"
  alarm_actions       = [local.alerts_topic]
  ok_actions          = [local.alerts_topic]
}

# 正常な画面のタスクが3分続けて0（サイトが開けない）
resource "aws_cloudwatch_metric_alarm" "web_unhealthy" {
  count               = var.enable_alerts ? 1 : 0
  alarm_name          = "${local.name}-web-no-healthy-task"
  alarm_description   = "ロードバランサーから見て、正常な画面のタスクが3分続けてない。ECS のサービス web のイベントとログを確かめる"
  namespace           = "AWS/ApplicationELB"
  metric_name         = "HealthyHostCount"
  dimensions          = { LoadBalancer = aws_lb.web.arn_suffix, TargetGroup = aws_lb_target_group.web.arn_suffix }
  statistic           = "Minimum"
  period              = 60
  evaluation_periods  = 3
  threshold           = 1
  comparison_operator = "LessThanThreshold"
  treat_missing_data  = "breaching"
  alarm_actions       = [local.alerts_topic]
  ok_actions          = [local.alerts_topic]
}

# ワーカーの内部API のタスクが動いていない（動いていれば、CPU の値が毎分届く）
resource "aws_cloudwatch_metric_alarm" "worker_not_running" {
  count               = var.enable_alerts ? 1 : 0
  alarm_name          = "${local.name}-worker-not-running"
  alarm_description   = "ワーカーの内部API のタスクが10分続けて動いていない。ECS のサービス worker のイベントとログを確かめる"
  namespace           = "AWS/ECS"
  metric_name         = "CPUUtilization"
  dimensions          = { ClusterName = aws_ecs_cluster.main.name, ServiceName = aws_ecs_service.worker.name }
  statistic           = "SampleCount"
  period              = 300
  evaluation_periods  = 2
  threshold           = 1
  comparison_operator = "LessThanThreshold"
  treat_missing_data  = "breaching"
  alarm_actions       = [local.alerts_topic]
  ok_actions          = [local.alerts_topic]
}

# WAF が、同じ IP からの多すぎるアクセス（waf.tf の rate-limit）を止めた（設計判断 183）。
# ログインの総当たりや、画面の連続した読み込みの目安になる。止めた数の指標は、止めたときだけ届く
# （0 の間は値がない）ので、値がない間は正常として扱う
resource "aws_cloudwatch_metric_alarm" "waf_rate_limited" {
  count               = var.enable_alerts ? 1 : 0
  alarm_name          = "${local.name}-waf-rate-limited"
  alarm_description   = "同じ IP から5分間に${var.waf_rate_limit}回を超えるアクセスがあり、WAF が止めた。CloudWatch Logs の ${aws_cloudwatch_log_group.waf.name} で IP と道を確かめる。携帯回線などで多くの人が同じ IP を使っているだけなら、waf_rate_limit を上げる"
  namespace           = "AWS/WAFV2"
  metric_name         = "BlockedRequests"
  dimensions          = { WebACL = local.waf_web_metric, Rule = local.waf_rate_limit_metric, Region = var.region }
  statistic           = "Sum"
  period              = 300
  evaluation_periods  = 1
  threshold           = 1
  comparison_operator = "GreaterThanOrEqualToThreshold"
  treat_missing_data  = "notBreaching"
  alarm_actions       = [local.alerts_topic]
  ok_actions          = [local.alerts_topic]
}

# ---------------------------------------------------------------- EventBridge の通知

# 夜のバッチ・毎晩のバックアップ・年齢確認の機械の確認など、ワーカーのイメージで動かす定期のタスクが失敗した
# （0 以外で終わった、または始まらなかった）
resource "aws_cloudwatch_event_rule" "batch_failed" {
  count       = var.enable_alerts ? 1 : 0
  name        = "${local.name}-batch-failed"
  description = "The scheduled batch task stopped with a non-zero exit code or failed to start"
  event_pattern = jsonencode({
    source        = ["aws.ecs"]
    "detail-type" = ["ECS Task State Change"]
    detail = {
      clusterArn = [aws_ecs_cluster.main.arn]
      lastStatus = ["STOPPED"]
      taskDefinitionArn = [
        for family in concat(
          [aws_ecs_task_definition.batch.family],
          aws_ecs_task_definition.backup[*].family,
          aws_ecs_task_definition.age_check[*].family,
        ) :
        { prefix = "arn:${local.partition}:ecs:${var.region}:${local.account_id}:task-definition/${family}:" }
      ]
      "$or" = [
        { containers = { exitCode = [{ "anything-but" = 0 }] } },
        { stopCode = ["TaskFailedToStart"] },
      ]
    }
  })
}

resource "aws_cloudwatch_event_target" "batch_failed" {
  count = var.enable_alerts ? 1 : 0
  rule  = aws_cloudwatch_event_rule.batch_failed[0].name
  arn   = aws_sns_topic.alerts[0].arn

  input_transformer {
    input_paths = {
      at     = "$.time"
      reason = "$.detail.stoppedReason"
      task   = "$.detail.taskArn"
    }
    input_template = "\"[Sakini] 定期のタスク（夜のバッチ・バックアップなど）が失敗しました。時刻（UTC）: <at> / 理由: <reason> / タスク: <task> / ログ: CloudWatch Logs の ${aws_cloudwatch_log_group.app["batch"].name}\""
  }
}

# GuardDuty の重い検出（深刻度 7 以上）
resource "aws_cloudwatch_event_rule" "guardduty_high" {
  count       = var.enable_alerts && var.enable_guardduty ? 1 : 0
  name        = "${local.name}-guardduty-high"
  description = "GuardDuty findings with severity 7 or higher"
  event_pattern = jsonencode({
    source        = ["aws.guardduty"]
    "detail-type" = ["GuardDuty Finding"]
    detail        = { severity = [{ numeric = [">=", 7] }] }
  })
}

resource "aws_cloudwatch_event_target" "guardduty_high" {
  count = var.enable_alerts && var.enable_guardduty ? 1 : 0
  rule  = aws_cloudwatch_event_rule.guardduty_high[0].name
  arn   = aws_sns_topic.alerts[0].arn

  input_transformer {
    input_paths = {
      severity = "$.detail.severity"
      title    = "$.detail.title"
      type     = "$.detail.type"
    }
    input_template = "\"[Sakini] GuardDuty が重い検出をしました。深刻度: <severity> / 種類: <type> / 内容: <title> / GuardDuty のコンソールで確かめてください\""
  }
}

# ---------------------------------------------------------------- 費用

# 月の予算：実際の費用が8割を超えたとき、月末に予算を超えそうなときにメールする（このアカウント全体の費用）
resource "aws_budgets_budget" "monthly" {
  count        = var.enable_alerts && var.monthly_budget_usd > 0 ? 1 : 0
  name         = "${local.name}-monthly"
  budget_type  = "COST"
  limit_amount = tostring(var.monthly_budget_usd)
  limit_unit   = "USD"
  time_unit    = "MONTHLY"

  notification {
    comparison_operator        = "GREATER_THAN"
    threshold                  = 80
    threshold_type             = "PERCENTAGE"
    notification_type          = "ACTUAL"
    subscriber_email_addresses = [local.alert_email]
  }

  notification {
    comparison_operator        = "GREATER_THAN"
    threshold                  = 100
    threshold_type             = "PERCENTAGE"
    notification_type          = "FORECASTED"
    subscriber_email_addresses = [local.alert_email]
  }
}
