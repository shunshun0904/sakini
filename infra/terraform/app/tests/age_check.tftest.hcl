# 年齢確認の機械の確認（設計判断 174）：既定では何も作らない。有効にしたら、タスクだけが Rekognition と Bedrock を
# 東京で呼べ、Supabase はワーカーと同じ鍵だけを読み、失敗は運営に知らせる。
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

# Supabase の secret キーの3つの入れ物だけは、どれを使っているかを見分けられるよう、別々の ARN にする
override_resource {
  target          = aws_secretsmanager_secret.app["supabase_secret_key"]
  override_during = plan
  values = {
    arn = "arn:aws:secretsmanager:ap-northeast-1:123456789012:secret:sakini/production/supabase-secret-key-AbCdEf"
  }
}
override_resource {
  target          = aws_secretsmanager_secret.app["supabase_secret_key_worker"]
  override_during = plan
  values = {
    arn = "arn:aws:secretsmanager:ap-northeast-1:123456789012:secret:sakini/production/supabase-secret-key-worker-AbCdEf"
  }
}
override_resource {
  target          = aws_secretsmanager_secret.app["supabase_secret_key_backup"]
  override_during = plan
  values = {
    arn = "arn:aws:secretsmanager:ap-northeast-1:123456789012:secret:sakini/production/supabase-secret-key-backup-AbCdEf"
  }
}

run "age_checks_off_by_default" {
  command = plan

  assert {
    condition = (
      length(aws_ecs_task_definition.age_check) == 0
      && length(aws_scheduler_schedule.age_checks) == 0
      && length(aws_iam_role.age_check_task) == 0
      && length(aws_security_group.age_check) == 0
      && !contains(keys(aws_iam_role.execution), "age_check")
    )
    error_message = "有効にしていないのに、年齢確認の機械の確認のタスク・予定・ロールを作っている"
  }
}

run "age_checks_on" {
  command = plan

  variables {
    enable_age_checks = true
  }

  # 予定のロールが始められるタスクと渡せるロールを確かめるため、作るときに決まる ARN を計画の時点で決める
  override_resource {
    target          = aws_ecs_task_definition.batch
    override_during = plan
    values          = { arn_without_revision = "arn:aws:ecs:ap-northeast-1:123456789012:task-definition/sakini-production-batch" }
  }
  override_resource {
    target          = aws_ecs_task_definition.backup
    override_during = plan
    values          = { arn_without_revision = "arn:aws:ecs:ap-northeast-1:123456789012:task-definition/sakini-production-backup" }
  }
  override_resource {
    target          = aws_ecs_task_definition.age_check
    override_during = plan
    values          = { arn_without_revision = "arn:aws:ecs:ap-northeast-1:123456789012:task-definition/sakini-production-age-check" }
  }
  override_resource {
    target          = aws_iam_role.execution
    override_during = plan
    values          = { arn = "arn:aws:iam::123456789012:role/sakini-production-execution" }
  }
  override_resource {
    target          = aws_iam_role.backup_task
    override_during = plan
    values          = { arn = "arn:aws:iam::123456789012:role/sakini-production-backup-task" }
  }
  override_resource {
    target          = aws_iam_role.age_check_task
    override_during = plan
    values          = { arn = "arn:aws:iam::123456789012:role/sakini-production-age-check-task" }
  }

  assert {
    condition     = jsondecode(aws_ecs_task_definition.age_check[0].container_definitions)[0].command == ["python", "-m", "sakini_worker.age_check"]
    error_message = "タスクが年齢確認の機械の確認を動かさない"
  }
  assert {
    condition = alltrue([
      for pair in [
        ["AGE_CHECK_ENABLED", "true"],
        ["AGE_CHECK_AWS_REGION", "ap-northeast-1"],
        ["AGE_CHECK_MODEL", "anthropic.claude-haiku-5-5"],
        ["AGE_CHECK_FACE_SIMILARITY", "95"],
        ["APP_ENV", "production"],
        ] : one([
          for env in jsondecode(aws_ecs_task_definition.age_check[0].container_definitions)[0].environment : env.value if env.name == pair[0]
      ]) == pair[1]
    ])
    error_message = "年齢確認の機械の確認の設定（有効・東京・モデル・顔の基準・本番の目印）を渡していない"
  }
  # 秘密は Supabase の鍵だけ（Claude の API キー・メールの鍵・DB の接続先は渡さない）
  assert {
    condition     = [for secret in jsondecode(aws_ecs_task_definition.age_check[0].container_definitions)[0].secrets : secret.name] == ["SUPABASE_SECRET_KEY"]
    error_message = "年齢確認のタスクに、Supabase の鍵のほかの秘密を渡している"
  }
  assert {
    condition     = data.aws_iam_policy_document.execution_secrets["age_check"].statement[0].resources == toset([aws_secretsmanager_secret.app["supabase_secret_key"].arn])
    error_message = "年齢確認の実行のロールが、ワーカーと同じ鍵のほかの秘密を読める"
  }
  assert {
    condition     = jsondecode(aws_ecs_task_definition.age_check[0].container_definitions)[0].readonlyRootFilesystem
    error_message = "年齢確認のタスクの根のファイルシステムが読み取り専用になっていない"
  }
  # タスクのロールは、顔の検出と照合・Claude の呼び出しだけを、東京でだけできる
  assert {
    condition     = toset(flatten([for statement in data.aws_iam_policy_document.age_check_task[0].statement : tolist(statement.actions)])) == toset(["rekognition:DetectFaces", "rekognition:CompareFaces", "bedrock-mantle:CreateInference"])
    error_message = "年齢確認のタスクのロールが、決めた操作のほかを許す"
  }
  assert {
    condition = alltrue([
      for statement in data.aws_iam_policy_document.age_check_task[0].statement :
      length(statement.condition) == 1 && alltrue([
        for condition in statement.condition :
        condition.test == "StringEquals" && condition.variable == "aws:RequestedRegion" && length(condition.values) == 1 && contains(condition.values, "ap-northeast-1")
      ])
    ])
    error_message = "年齢確認のタスクのロールが、東京の外でも使える"
  }
  assert {
    condition     = aws_scheduler_schedule.age_checks[0].schedule_expression == "rate(30 minutes)"
    error_message = "年齢確認の機械の確認を、30分ごとに動かしていない"
  }
  # 予定から年齢確認のタスクを始められ、そのタスクのロールを渡せる
  assert {
    condition     = contains(data.aws_iam_policy_document.scheduler.statement[0].resources, "arn:aws:ecs:ap-northeast-1:123456789012:task-definition/sakini-production-age-check:*")
    error_message = "予定のロールが、年齢確認のタスクを始められない"
  }
  assert {
    condition     = contains(data.aws_iam_policy_document.scheduler.statement[1].resources, "arn:aws:iam::123456789012:role/sakini-production-age-check-task")
    error_message = "予定のロールが、年齢確認のタスクのロールを渡せない"
  }
}

# 鍵を分けたら、ワーカー用の鍵を読む
run "age_checks_use_worker_key" {
  command = plan

  variables {
    enable_age_checks             = true
    separate_supabase_secret_keys = true
  }

  assert {
    condition = one([
      for secret in jsondecode(aws_ecs_task_definition.age_check[0].container_definitions)[0].secrets : secret.valueFrom if secret.name == "SUPABASE_SECRET_KEY"
    ]) == aws_secretsmanager_secret.app["supabase_secret_key_worker"].arn
    error_message = "年齢確認のタスクが、ワーカー用の鍵を使っていない"
  }
  assert {
    condition     = data.aws_iam_policy_document.execution_secrets["age_check"].statement[0].resources == toset([aws_secretsmanager_secret.app["supabase_secret_key_worker"].arn])
    error_message = "年齢確認の実行のロールが、ワーカー用の鍵のほかを読める"
  }
}

# 顔の基準は 0〜100
run "age_check_face_similarity_range" {
  command = plan

  variables {
    age_check_face_similarity = 101
  }

  expect_failures = [var.age_check_face_similarity]
}
