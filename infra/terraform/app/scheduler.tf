# 毎晩の日次バッチ：EventBridge Scheduler が、決まった時刻（日本時間）に ECS のタスクを1つ動かす

data "aws_iam_policy_document" "scheduler_assume" {
  statement {
    actions = ["sts:AssumeRole"]
    principals {
      type        = "Service"
      identifiers = ["scheduler.amazonaws.com"]
    }
    condition {
      test     = "StringEquals"
      variable = "aws:SourceAccount"
      values   = [local.account_id]
    }
  }
}

resource "aws_iam_role" "scheduler" {
  name               = "${local.name}-scheduler"
  assume_role_policy = data.aws_iam_policy_document.scheduler_assume.json
}

data "aws_iam_policy_document" "scheduler" {
  statement {
    actions = ["ecs:RunTask"]
    # どの版のタスク定義でも始められる。ARN はタスク定義を参照せず、名前（ecs.tf の local.task_family）から組み立てる
    # （参照すると、日次バッチの設定を変えてタスク定義を作り直すたびに、この権限が中身は同じまま plan に出る）
    resources = [
      for family in concat(
        [local.task_family.batch],
        var.enable_backup ? [local.task_family.backup] : [],
        local.age_check_task ? [local.task_family.age_check] : [],
      ) :
      "arn:${local.partition}:ecs:${var.region}:${local.account_id}:task-definition/${family}:*"
    ]
    condition {
      test     = "ArnEquals"
      variable = "ecs:cluster"
      values   = [aws_ecs_cluster.main.arn]
    }
  }
  statement {
    actions = ["iam:PassRole"]
    resources = concat(
      compact([aws_iam_role.execution["worker"].arn, local.task_role_arn]),
      var.enable_backup ? [aws_iam_role.execution["backup"].arn, aws_iam_role.backup_task[0].arn] : [],
      local.age_check_task ? [aws_iam_role.execution["age_check"].arn, aws_iam_role.age_check_task[0].arn] : [],
    )
    condition {
      test     = "StringEquals"
      variable = "iam:PassedToService"
      values   = ["ecs-tasks.amazonaws.com"]
    }
  }
}

resource "aws_iam_role_policy" "scheduler" {
  name   = "run-daily-matching"
  role   = aws_iam_role.scheduler.id
  policy = data.aws_iam_policy_document.scheduler.json
}

resource "aws_scheduler_schedule" "daily_matching" {
  name                         = "${local.name}-daily-matching"
  description                  = "Daily matching batch (python -m sakini_worker.batch)"
  schedule_expression          = var.batch_schedule
  schedule_expression_timezone = "Asia/Tokyo"

  flexible_time_window {
    mode = "OFF"
  }

  target {
    arn      = aws_ecs_cluster.main.arn
    role_arn = aws_iam_role.scheduler.arn

    ecs_parameters {
      task_definition_arn = aws_ecs_task_definition.batch.arn
      launch_type         = "FARGATE"
      task_count          = 1

      network_configuration {
        subnets          = aws_subnet.private[*].id
        security_groups  = [aws_security_group.batch.id]
        assign_public_ip = false
      }
    }

    # タスクを始める呼び出しが失敗したら、1時間のあいだに2回までやり直す
    # （バッチは途中で止まっても、終わった組を二重に動かさない）
    retry_policy {
      maximum_retry_attempts       = 2
      maximum_event_age_in_seconds = 3600
    }
  }
}

# 未読のメッセージのメール通知（設計判断 64）と、AI どうしの数晩の会話の知らせ（設計判断 197）。
# 夜のバッチと同じタスク定義で、コマンドだけを替えて動かす。
# 失敗したら alerts.tf の「定期のタスクの失敗」で運営に知らせる（次の回でもう一度送るので、やり直しはしない）
resource "aws_scheduler_schedule" "message_notifications" {
  count                        = var.enable_message_notifications ? 1 : 0
  name                         = "${local.name}-message-notifications"
  description                  = "Notify users about unread messages and AI matching talks (python -m sakini_worker.message_notifications)"
  schedule_expression          = var.message_notifications_schedule
  schedule_expression_timezone = "Asia/Tokyo"

  flexible_time_window {
    mode = "OFF"
  }

  target {
    arn      = aws_ecs_cluster.main.arn
    role_arn = aws_iam_role.scheduler.arn
    input = jsonencode({
      containerOverrides = [{
        name    = "batch"
        command = ["python", "-m", "sakini_worker.message_notifications"]
      }]
    })

    ecs_parameters {
      task_definition_arn = aws_ecs_task_definition.batch.arn
      launch_type         = "FARGATE"
      task_count          = 1

      network_configuration {
        subnets          = aws_subnet.private[*].id
        security_groups  = [aws_security_group.batch.id]
        assign_public_ip = false
      }
    }

    retry_policy {
      maximum_retry_attempts       = 0
      maximum_event_age_in_seconds = 300
    }
  }
}

# Google Play の課金の同期（設計判断 106）。夜のバッチと同じタスク定義で、コマンドだけを替えて動かす。
# 失敗したら alerts.tf の「定期のタスクの失敗」で運営に知らせる（書けなかった通知は Pub/Sub に残り、次の回で読む）
resource "aws_scheduler_schedule" "google_play_sync" {
  count                        = var.google_play_enabled ? 1 : 0
  name                         = "${local.name}-google-play-sync"
  description                  = "Sync Google Play subscriptions (python -m sakini_worker.google_play)"
  schedule_expression          = var.google_play_sync_schedule
  schedule_expression_timezone = "Asia/Tokyo"

  flexible_time_window {
    mode = "OFF"
  }

  target {
    arn      = aws_ecs_cluster.main.arn
    role_arn = aws_iam_role.scheduler.arn
    input = jsonencode({
      containerOverrides = [{
        name    = "batch"
        command = ["python", "-m", "sakini_worker.google_play"]
      }]
    })

    ecs_parameters {
      task_definition_arn = aws_ecs_task_definition.batch.arn
      launch_type         = "FARGATE"
      task_count          = 1

      network_configuration {
        subnets          = aws_subnet.private[*].id
        security_groups  = [aws_security_group.batch.id]
        assign_public_ip = false
      }
    }

    retry_policy {
      maximum_retry_attempts       = 0
      maximum_event_age_in_seconds = 300
    }
  }
}

# 運営への通知（通報の急増・審査の滞留）。夜のバッチと同じタスク定義で、コマンドだけを替える（設計判断 66）
resource "aws_scheduler_schedule" "ops_alerts" {
  count                        = var.enable_ops_alerts ? 1 : 0
  name                         = "${local.name}-ops-alerts"
  description                  = "Email the operator about report spikes and review backlogs (python -m sakini_worker.ops_alerts)"
  schedule_expression          = var.ops_alerts_schedule
  schedule_expression_timezone = "Asia/Tokyo"

  flexible_time_window {
    mode = "OFF"
  }

  target {
    arn      = aws_ecs_cluster.main.arn
    role_arn = aws_iam_role.scheduler.arn
    input = jsonencode({
      containerOverrides = [{
        name    = "batch"
        command = ["python", "-m", "sakini_worker.ops_alerts"]
      }]
    })

    ecs_parameters {
      task_definition_arn = aws_ecs_task_definition.batch.arn
      launch_type         = "FARGATE"
      task_count          = 1

      network_configuration {
        subnets          = aws_subnet.private[*].id
        security_groups  = [aws_security_group.batch.id]
        assign_public_ip = false
      }
    }

    retry_policy {
      maximum_retry_attempts       = 0
      maximum_event_age_in_seconds = 300
    }
  }
}

# 3・6・12か月のプランの更新の前のお知らせ（設計判断 133）。夜のバッチと同じタスク定義で、コマンドだけを替える。
# 失敗したら alerts.tf の「定期のタスクの失敗」で運営に知らせる（送れなかった分は次の日にもう一度送る）
resource "aws_scheduler_schedule" "renewal_reminders" {
  count                        = var.enable_renewal_reminders ? 1 : 0
  name                         = "${local.name}-renewal-reminders"
  description                  = "Email members on 3/6/12-month plans before renewal (python -m sakini_worker.renewal_reminders)"
  schedule_expression          = var.renewal_reminders_schedule
  schedule_expression_timezone = "Asia/Tokyo"

  flexible_time_window {
    mode = "OFF"
  }

  target {
    arn      = aws_ecs_cluster.main.arn
    role_arn = aws_iam_role.scheduler.arn
    input = jsonencode({
      containerOverrides = [{
        name    = "batch"
        command = ["python", "-m", "sakini_worker.renewal_reminders"]
      }]
    })

    ecs_parameters {
      task_definition_arn = aws_ecs_task_definition.batch.arn
      launch_type         = "FARGATE"
      task_count          = 1

      network_configuration {
        subnets          = aws_subnet.private[*].id
        security_groups  = [aws_security_group.batch.id]
        assign_public_ip = false
      }
    }

    retry_policy {
      maximum_retry_attempts       = 0
      maximum_event_age_in_seconds = 300
    }
  }
}

# 毎晩のバックアップ（設計判断 88。backup.tf）。夜のバッチが終わったあとの、利用の少ない時刻に動かす。
# 失敗したら alerts.tf の「定期のタスクの失敗」で運営に知らせる
resource "aws_scheduler_schedule" "backup" {
  count                        = var.enable_backup ? 1 : 0
  name                         = "${local.name}-backup"
  description                  = "Nightly backup of the database and approved photos (python -m sakini_worker.backup)"
  schedule_expression          = var.backup_schedule
  schedule_expression_timezone = "Asia/Tokyo"

  flexible_time_window {
    mode = "OFF"
  }

  target {
    arn      = aws_ecs_cluster.main.arn
    role_arn = aws_iam_role.scheduler.arn

    ecs_parameters {
      task_definition_arn = aws_ecs_task_definition.backup[0].arn
      launch_type         = "FARGATE"
      task_count          = 1

      network_configuration {
        subnets          = aws_subnet.private[*].id
        security_groups  = [aws_security_group.backup[0].id]
        assign_public_ip = false
      }
    }

    # タスクを始める呼び出しが失敗したら、1時間のあいだに2回までやり直す（同じ日の写しは上書きする）
    retry_policy {
      maximum_retry_attempts       = 2
      maximum_event_age_in_seconds = 3600
    }
  }
}
