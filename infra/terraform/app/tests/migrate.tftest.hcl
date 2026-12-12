# デプロイの前のマイグレーション（設計判断 199）：タスクは DB の接続先だけを読み、AWS の権限を持たず、根は読み取り専用。
# デプロイのロールは、このタスクを動かして結果を読めるだけで、DB の接続先の秘密は読めない。
# 失敗したら運営に知らせ、GitHub の変数 MIGRATE_TASK に入れる出力は、タスクとそろっている。
# AWS にはつながず、模擬のプロバイダーで、作られるものを確かめる（hardening.tftest.hcl と同じ模擬）
mock_provider "aws" {
  mock_data "aws_iam_policy_document" {
    defaults = {
      json = "{\"Version\":\"2012-10-17\",\"Statement\":[]}"
    }
  }
  mock_data "aws_partition" {
    defaults = {
      partition = "aws"
    }
  }
  mock_data "aws_caller_identity" {
    defaults = {
      account_id = "123456789012"
    }
  }
  mock_data "aws_elb_service_account" {
    defaults = {
      arn = "arn:aws:iam::582318560864:root"
    }
  }
  override_data {
    target = data.aws_availability_zones.available
    values = { names = ["ap-northeast-1a", "ap-northeast-1c", "ap-northeast-1d"] }
  }
  # コンテナの定義（イメージの場所と秘密の ARN を含む）が計画の時点で決まるように、作るときに決まる値を与える
  override_resource {
    target          = aws_ecr_repository.app
    override_during = plan
    values = {
      repository_url = "123456789012.dkr.ecr.ap-northeast-1.amazonaws.com/sakini/app"
    }
  }
  override_resource {
    target          = aws_secretsmanager_secret.app
    override_during = plan
    values = {
      arn = "arn:aws:secretsmanager:ap-northeast-1:123456789012:secret:sakini/production/test-AbCdEf"
    }
  }
  # ロードバランサーの受け口が形を確かめるので、証明書の ARN は形の正しい値にする
  override_resource {
    target          = aws_acm_certificate.web
    override_during = plan
    values = {
      arn = "arn:aws:acm:ap-northeast-1:123456789012:certificate/00000000-0000-0000-0000-000000000000"
      domain_validation_options = [
        {
          domain_name           = "sakini.example.jp"
          resource_record_name  = "_a.sakini.example.jp."
          resource_record_type  = "CNAME"
          resource_record_value = "_a.acm-validations.aws."
        },
      ]
    }
  }
}

variables {
  domain_name      = "sakini.example.jp"
  route53_zone_id  = "Z0123456789ABCDEFGHIJ"
  supabase_url     = "https://example.supabase.co"
  mail_operator_to = "ops@example.jp"
  redirect_www     = false
}

# DB の接続先と、マイグレーションのイメージ・実行のロール・ログ・クラスターは、見分けられるよう別々の値にする
override_resource {
  target          = aws_secretsmanager_secret.app["database_url"]
  override_during = plan
  values = {
    arn = "arn:aws:secretsmanager:ap-northeast-1:123456789012:secret:sakini/production/database-url-AbCdEf"
  }
}
override_resource {
  target          = aws_ecr_repository.app["migrate"]
  override_during = plan
  values = {
    arn            = "arn:aws:ecr:ap-northeast-1:123456789012:repository/sakini/migrate"
    repository_url = "123456789012.dkr.ecr.ap-northeast-1.amazonaws.com/sakini/migrate"
  }
}
override_resource {
  target          = aws_iam_role.execution
  override_during = plan
  values          = { arn = "arn:aws:iam::123456789012:role/sakini-production-execution" }
}
override_resource {
  target          = aws_iam_role.execution["migrate"]
  override_during = plan
  values          = { arn = "arn:aws:iam::123456789012:role/sakini-production-migrate-execution" }
}
override_resource {
  target          = aws_cloudwatch_log_group.app["migrate"]
  override_during = plan
  values          = { arn = "arn:aws:logs:ap-northeast-1:123456789012:log-group:/sakini/production/migrate" }
}
override_resource {
  target          = aws_ecs_cluster.main
  override_during = plan
  values          = { arn = "arn:aws:ecs:ap-northeast-1:123456789012:cluster/sakini-production" }
}
# マイグレーションのタスク定義とサービスの ARN は与えない（デプロイのロールの権限は、それらを参照せず名前から組み立てる）

run "migrate_task" {
  command = plan

  # 渡す秘密は DB の接続先だけ（Supabase の鍵・Claude の API キー・メールの鍵は渡さない）
  assert {
    condition     = jsondecode(aws_ecs_task_definition.migrate.container_definitions)[0].secrets == [{ name = "DATABASE_URL", valueFrom = aws_secretsmanager_secret.app["database_url"].arn }]
    error_message = "マイグレーションのタスクに、DB の接続先のほかの秘密を渡している（または DB の接続先を渡していない）"
  }
  assert {
    condition     = data.aws_iam_policy_document.execution_secrets["migrate"].statement[0].resources == toset([aws_secretsmanager_secret.app["database_url"].arn])
    error_message = "マイグレーションの実行のロールが、DB の接続先のほかの秘密を読める"
  }
  # AWS の権限を持たない（タスクのロールを付けない）
  assert {
    condition     = aws_ecs_task_definition.migrate.task_role_arn == null
    error_message = "マイグレーションのタスクに、タスクのロール（AWS の権限）を付けている"
  }
  # 根は読み取り専用で、/tmp だけを書ける（設計判断 149）
  assert {
    condition = (
      jsondecode(aws_ecs_task_definition.migrate.container_definitions)[0].readonlyRootFilesystem
      && jsondecode(aws_ecs_task_definition.migrate.container_definitions)[0].mountPoints == [{ sourceVolume = "tmp", containerPath = "/tmp", readOnly = false }]
      && [for volume in aws_ecs_task_definition.migrate.volume : volume.name] == ["tmp"]
    )
    error_message = "マイグレーションのタスクの根が読み取り専用でない、または /tmp に書ける領域がない"
  }
  # イメージはマイグレーション用の置き場の main（デプロイのたびにコミットのイメージを main にする）
  assert {
    condition     = jsondecode(aws_ecs_task_definition.migrate.container_definitions)[0].image == "123456789012.dkr.ecr.ap-northeast-1.amazonaws.com/sakini/migrate:main"
    error_message = "マイグレーションのタスクが、マイグレーション用のイメージの main を使っていない"
  }
  assert {
    condition     = aws_ecr_repository.app["migrate"].image_tag_mutability == "IMMUTABLE_WITH_EXCLUSION"
    error_message = "マイグレーションのイメージの置き場で、main 以外のタグを上書きできる"
  }
  # ログはデプロイのロールが読める決まった場所に出す（ワークフローは migrate/migrate/<タスクの ID> を読む）
  assert {
    condition = (
      jsondecode(aws_ecs_task_definition.migrate.container_definitions)[0].logConfiguration.options["awslogs-group"] == "/sakini/production/migrate"
      && jsondecode(aws_ecs_task_definition.migrate.container_definitions)[0].logConfiguration.options["awslogs-stream-prefix"] == "migrate"
      && jsondecode(aws_ecs_task_definition.migrate.container_definitions)[0].name == "migrate"
    )
    error_message = "マイグレーションのログの場所（ロググループ・ストリームの頭・コンテナの名前）が、ワークフローの読む場所と違う"
  }
  # 受ける通信はなく、外へは HTTPS と DB（5432）だけ
  assert {
    condition = (
      aws_vpc_security_group_egress_rule.migrate_https.from_port == 443 && aws_vpc_security_group_egress_rule.migrate_https.to_port == 443
      && aws_vpc_security_group_egress_rule.migrate_postgres.from_port == 5432 && aws_vpc_security_group_egress_rule.migrate_postgres.to_port == 5432
      && aws_vpc_security_group_egress_rule.migrate_https.ip_protocol == "tcp" && aws_vpc_security_group_egress_rule.migrate_postgres.ip_protocol == "tcp"
    )
    error_message = "マイグレーションのタスクの外への通信が、HTTPS と DB（5432）だけになっていない"
  }
}

# デプロイのロール：このクラスターでマイグレーションのタスクだけを動かし、そのタスクだけに実行のロールを渡し、
# そのログだけを読める。DB の接続先などの秘密は読めない
run "deploy_role_can_run_migrations_only" {
  command = plan

  assert {
    condition = (
      toset(one([for statement in data.aws_iam_policy_document.github_deploy.statement : statement if statement.sid == "RunMigrateTask"]).actions) == toset(["ecs:RunTask"])
      && toset(one([for statement in data.aws_iam_policy_document.github_deploy.statement : statement if statement.sid == "RunMigrateTask"]).resources) == toset(["arn:aws:ecs:ap-northeast-1:123456789012:task-definition/sakini-production-migrate:*"])
    )
    error_message = "デプロイのロールが、マイグレーションのほかのタスクを動かせる"
  }
  assert {
    condition = alltrue([
      for condition in one([for statement in data.aws_iam_policy_document.github_deploy.statement : statement if statement.sid == "RunMigrateTask"]).condition :
      condition.test == "ArnEquals" && condition.variable == "ecs:cluster" && length(condition.values) == 1 && contains(condition.values, "arn:aws:ecs:ap-northeast-1:123456789012:cluster/sakini-production")
    ]) && length(one([for statement in data.aws_iam_policy_document.github_deploy.statement : statement if statement.sid == "RunMigrateTask"]).condition) == 1
    error_message = "デプロイのロールが、ほかのクラスターでマイグレーションのタスクを動かせる"
  }
  assert {
    condition = (
      toset(one([for statement in data.aws_iam_policy_document.github_deploy.statement : statement if statement.sid == "WatchMigrateTask"]).actions) == toset(["ecs:DescribeTasks", "ecs:StopTask"])
      && toset(one([for statement in data.aws_iam_policy_document.github_deploy.statement : statement if statement.sid == "WatchMigrateTask"]).resources) == toset(["arn:aws:ecs:ap-northeast-1:123456789012:task/sakini-production/*"])
    )
    error_message = "デプロイのロールが、このクラスターのほかでタスクを見る・止めることができる"
  }
  assert {
    condition = (
      toset(one([for statement in data.aws_iam_policy_document.github_deploy.statement : statement if statement.sid == "PassMigrateRole"]).resources) == toset(["arn:aws:iam::123456789012:role/sakini-production-migrate-execution"])
      && alltrue([
        for condition in one([for statement in data.aws_iam_policy_document.github_deploy.statement : statement if statement.sid == "PassMigrateRole"]).condition :
        condition.test == "StringEquals" && condition.variable == "iam:PassedToService" && length(condition.values) == 1 && contains(condition.values, "ecs-tasks.amazonaws.com")
      ])
    )
    error_message = "デプロイのロールが、マイグレーションの実行のロールのほかを渡せる（または ECS のタスクのほかへ渡せる）"
  }
  assert {
    condition = (
      toset(one([for statement in data.aws_iam_policy_document.github_deploy.statement : statement if statement.sid == "ReadMigrateLogs"]).actions) == toset(["logs:GetLogEvents"])
      && toset(one([for statement in data.aws_iam_policy_document.github_deploy.statement : statement if statement.sid == "ReadMigrateLogs"]).resources) == toset(["arn:aws:logs:ap-northeast-1:123456789012:log-group:/sakini/production/migrate:log-stream:*"])
    )
    error_message = "デプロイのロールが、マイグレーションのほかのログを読める"
  }
  assert {
    condition     = contains(one([for statement in data.aws_iam_policy_document.github_deploy.statement : statement if statement.sid == "EcrPush"]).resources, "arn:aws:ecr:ap-northeast-1:123456789012:repository/sakini/migrate")
    error_message = "デプロイのロールが、マイグレーションのイメージを載せられない"
  }
  # 入れ替えられるのは、このクラスターの画面とワーカーのサービスだけ
  assert {
    condition = toset(one([for statement in data.aws_iam_policy_document.github_deploy.statement : statement if statement.sid == "EcsDeploy"]).resources) == toset([
      "arn:aws:ecs:ap-northeast-1:123456789012:service/sakini-production/web",
      "arn:aws:ecs:ap-northeast-1:123456789012:service/sakini-production/worker",
    ])
    error_message = "デプロイのロールが、このクラスターの画面とワーカーのほかのサービスを入れ替えられる（またはこの2つを入れ替えられない）"
  }
  # できる操作はこれだけ（秘密を読む・タスク定義やロールを書き換える・ほかのログを読む操作はない）
  assert {
    condition = toset(flatten([for statement in data.aws_iam_policy_document.github_deploy.statement : tolist(statement.actions)])) == toset([
      "ecr:GetAuthorizationToken",
      "ecr:BatchCheckLayerAvailability", "ecr:BatchGetImage", "ecr:CompleteLayerUpload", "ecr:DescribeImages",
      "ecr:InitiateLayerUpload", "ecr:PutImage", "ecr:UploadLayerPart",
      "ecs:UpdateService", "ecs:DescribeServices",
      "ecs:RunTask", "ecs:DescribeTasks", "ecs:StopTask",
      "iam:PassRole",
      "logs:GetLogEvents",
    ])
    error_message = "デプロイのロールが、決めた操作のほか（秘密を読む・構成を変えるなど）をできる"
  }
}

# GitHub の変数 MIGRATE_TASK に入れる出力は、タスク・ログ・ネットワークとそろっている（ワークフローはこれだけで動かす）
run "migrate_task_output" {
  command = plan

  override_resource {
    target          = aws_subnet.private
    override_during = plan
    values          = { id = "subnet-0123456789abcdef0" }
  }
  override_resource {
    target          = aws_security_group.migrate
    override_during = plan
    values          = { id = "sg-0123456789abcdef0" }
  }

  assert {
    condition = jsondecode(output.migrate_task) == {
      repository        = "123456789012.dkr.ecr.ap-northeast-1.amazonaws.com/sakini/migrate"
      cluster           = "sakini-production"
      task_definition   = "sakini-production-migrate"
      container         = "migrate"
      log_group         = "/sakini/production/migrate"
      log_stream_prefix = "migrate"
      network_configuration = {
        awsvpcConfiguration = {
          subnets        = ["subnet-0123456789abcdef0", "subnet-0123456789abcdef0"]
          securityGroups = ["sg-0123456789abcdef0"]
          assignPublicIp = "DISABLED"
        }
      }
    }
    error_message = "MIGRATE_TASK に入れる出力が、マイグレーションのタスク・ログ・ネットワーク（非公開のサブネット・公開の IP なし）とそろっていない"
  }
  assert {
    condition = (
      jsondecode(output.migrate_task).task_definition == aws_ecs_task_definition.migrate.family
      && jsondecode(output.migrate_task).container == jsondecode(aws_ecs_task_definition.migrate.container_definitions)[0].name
      && jsondecode(output.migrate_task).log_group == jsondecode(aws_ecs_task_definition.migrate.container_definitions)[0].logConfiguration.options["awslogs-group"]
      && jsondecode(output.migrate_task).log_stream_prefix == jsondecode(aws_ecs_task_definition.migrate.container_definitions)[0].logConfiguration.options["awslogs-stream-prefix"]
    )
    error_message = "MIGRATE_TASK のタスク定義・コンテナ・ロググループ・ログのストリームの頭が、タスクの定義と食い違う"
  }
}

# 失敗（0 以外で終わった・始まらなかった）したら運営に知らせる。知らせを止めたら作らない
run "migrate_failed_alert" {
  command = plan

  assert {
    condition = jsondecode(aws_cloudwatch_event_rule.migrate_failed[0].event_pattern).detail.taskDefinitionArn == [
      { prefix = "arn:aws:ecs:ap-northeast-1:123456789012:task-definition/sakini-production-migrate:" },
    ]
    error_message = "失敗の知らせが、マイグレーションのタスクを見ていない"
  }
  assert {
    condition = (
      jsondecode(aws_cloudwatch_event_rule.migrate_failed[0].event_pattern).detail.lastStatus == ["STOPPED"]
      && jsondecode(aws_cloudwatch_event_rule.migrate_failed[0].event_pattern).detail.clusterArn == ["arn:aws:ecs:ap-northeast-1:123456789012:cluster/sakini-production"]
      && jsondecode(aws_cloudwatch_event_rule.migrate_failed[0].event_pattern).detail["$or"] == [
        { containers = { exitCode = [{ "anything-but" = 0 }] } },
        { stopCode = ["TaskFailedToStart"] },
      ]
    )
    error_message = "失敗の知らせが、このクラスターで止まったタスクのうち、0 以外で終わった・始まらなかったものを拾わない"
  }
  assert {
    condition     = aws_cloudwatch_event_target.migrate_failed[0].rule == aws_cloudwatch_event_rule.migrate_failed[0].name
    error_message = "失敗の知らせを、運営への通知へ送っていない"
  }
}

run "migrate_failed_alert_off" {
  command = plan

  variables {
    enable_alerts = false
  }

  assert {
    condition     = length(aws_cloudwatch_event_rule.migrate_failed) == 0 && length(aws_cloudwatch_event_target.migrate_failed) == 0
    error_message = "運営への通知を止めたのに、マイグレーションの失敗の知らせを作っている"
  }
}

# ECS Exec を許しても、マイグレーションのタスクは入らないので、根は読み取り専用のまま
run "migrate_task_readonly_with_ecs_exec" {
  command = plan

  variables {
    enable_ecs_exec = true
  }

  # 付けてしまったときに、計画の時点で食い違いが分かるように、ECS Exec のロールの ARN を決める
  override_resource {
    target          = aws_iam_role.task_exec
    override_during = plan
    values          = { arn = "arn:aws:iam::123456789012:role/sakini-production-task-exec" }
  }

  assert {
    condition     = jsondecode(aws_ecs_task_definition.migrate.container_definitions)[0].readonlyRootFilesystem && aws_ecs_task_definition.migrate.task_role_arn == null
    error_message = "ECS Exec を許したら、マイグレーションのタスクの根が書けるようになった（またはタスクのロールが付いた）"
  }
}
