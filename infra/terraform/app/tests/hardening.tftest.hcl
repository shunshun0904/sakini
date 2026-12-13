# 手元の診断（設計判断 115）を受けた守り：ロードバランサーのアクセスの記録と、VPC の既定のセキュリティグループ。
# 構成とリスクの資料から選んだ守り：コンテナの根のファイルシステムを読み取り専用にする（設計判断 149）、
# 管理画面の入口を絞る（設計判断 150）、Supabase の secret キーを部品ごとに分ける（設計判断 152）、
# 同じ IP からの多すぎるアクセスを WAF が止めたら運営へ知らせる（設計判断 183）、
# デプロイのロールをデプロイのワークフローのジョブだけに絞る（設計判断 231）。
# AWS にはつながず、模擬のプロバイダーで、作られるものを確かめる（www_redirect.tftest.hcl と同じ模擬）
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

run "alb_access_logs_on" {
  command = plan

  assert {
    condition     = one(aws_lb.web.access_logs).enabled && one(aws_lb.web.access_logs).prefix == "alb"
    error_message = "ロードバランサーのアクセスの記録が有効になっていない"
  }
  assert {
    condition     = one(one(aws_s3_bucket_lifecycle_configuration.alb_logs[0].rule).expiration).days == 90
    error_message = "アクセスの記録が、ほかのログと同じ日数（90日）で消えない"
  }
  assert {
    condition = alltrue([
      aws_s3_bucket_public_access_block.alb_logs[0].block_public_acls,
      aws_s3_bucket_public_access_block.alb_logs[0].block_public_policy,
      aws_s3_bucket_public_access_block.alb_logs[0].ignore_public_acls,
      aws_s3_bucket_public_access_block.alb_logs[0].restrict_public_buckets,
    ])
    error_message = "アクセスの記録のバケットが、外から見られないようになっていない"
  }
  assert {
    condition     = endswith(aws_default_security_group.default.tags["Name"], "-default-unused")
    error_message = "VPC の既定のセキュリティグループを管理していない（規則を空にしていない）"
  }
}

run "alb_access_logs_off" {
  command = plan

  variables {
    alb_access_logs = false
  }

  assert {
    condition     = length(aws_s3_bucket.alb_logs) == 0 && length(aws_s3_bucket_policy.alb_logs) == 0
    error_message = "記録を止めたのに、記録のバケットを作っている"
  }
}

# コンテナの根のファイルシステムを読み取り専用にし、/tmp だけを書けるようにする（設計判断 149）
run "readonly_root_filesystem" {
  command = plan

  assert {
    condition = alltrue([
      for definitions in [
        aws_ecs_task_definition.web.container_definitions,
        aws_ecs_task_definition.worker.container_definitions,
        aws_ecs_task_definition.batch.container_definitions,
        aws_ecs_task_definition.backup[0].container_definitions,
      ] : jsondecode(definitions)[0].readonlyRootFilesystem
    ])
    error_message = "コンテナの根のファイルシステムが読み取り専用になっていない"
  }
  assert {
    condition = alltrue([
      for definitions in [
        aws_ecs_task_definition.web.container_definitions,
        aws_ecs_task_definition.worker.container_definitions,
        aws_ecs_task_definition.batch.container_definitions,
        aws_ecs_task_definition.backup[0].container_definitions,
      ] : jsondecode(definitions)[0].mountPoints == [{ sourceVolume = "tmp", containerPath = "/tmp", readOnly = false }]
    ])
    error_message = "/tmp に書ける領域を付けていない"
  }
  assert {
    condition = alltrue([
      for task in [
        aws_ecs_task_definition.web,
        aws_ecs_task_definition.worker,
        aws_ecs_task_definition.batch,
        aws_ecs_task_definition.backup[0],
      ] : [for volume in task.volume : volume.name] == ["tmp"]
    ])
    error_message = "タスクに /tmp の一時的な保存領域（tmp）がない"
  }
}

# ECS Exec は根に書けないと動かないので、使う間だけ書けるようにする
run "readonly_root_filesystem_off_with_ecs_exec" {
  command = plan

  variables {
    enable_ecs_exec = true
  }

  assert {
    condition = !anytrue([
      for definitions in [
        aws_ecs_task_definition.web.container_definitions,
        aws_ecs_task_definition.worker.container_definitions,
      ] : jsondecode(definitions)[0].readonlyRootFilesystem
    ])
    error_message = "ECS Exec を使う間も、根が読み取り専用のまま（コンテナに入れない）"
  }
}

# 管理画面（/admin・/api/admin・/operator）は、既定で日本からだけ開ける（設計判断 150）
run "admin_restrict_japan_only" {
  command = plan

  assert {
    condition     = contains([for rule in aws_wafv2_web_acl.web.rule : rule.name], "admin-restrict")
    error_message = "管理画面の入口を絞るルールがない"
  }
  assert {
    condition     = one([for rule in aws_wafv2_web_acl.web.rule : rule if rule.name == "admin-restrict"]).statement[0].and_statement[0].statement[0].regex_match_statement[0].regex_string == "^/(admin|api/admin|operator)(/|$)"
    error_message = "絞る道が、運営の画面・API・二要素認証の画面になっていない"
  }
  assert {
    condition     = one([for rule in aws_wafv2_web_acl.web.rule : rule if rule.name == "admin-restrict"]).statement[0].and_statement[0].statement[1].not_statement[0].statement[0].geo_match_statement[0].country_codes == tolist(["JP"])
    error_message = "既定で、日本の外からの管理画面を止めていない"
  }
  assert {
    condition     = length(aws_wafv2_ip_set.admin) == 0
    error_message = "IP を書いていないのに、IP の一覧を作っている"
  }
}

# IP を書いたときは、日本からで、かつその IP からだけ開ける
run "admin_restrict_japan_and_ip" {
  command = plan

  variables {
    admin_allowed_cidrs = ["203.0.113.10/32"]
  }

  # ルールが参照する IP の一覧の ARN を、計画の時点で決める
  override_resource {
    target          = aws_wafv2_ip_set.admin
    override_during = plan
    values = {
      arn = "arn:aws:wafv2:ap-northeast-1:123456789012:regional/ipset/sakini-production-admin-allowed/00000000-0000-0000-0000-000000000000"
    }
  }

  assert {
    condition     = aws_wafv2_ip_set.admin[0].addresses == toset(["203.0.113.10/32"])
    error_message = "書いた IP が、IP の一覧に入っていない"
  }
  assert {
    condition     = length(one([for rule in aws_wafv2_web_acl.web.rule : rule if rule.name == "admin-restrict"]).statement[0].and_statement[0].statement[1].or_statement[0].statement) == 2
    error_message = "国と IP のどちらかに外れたら止める形になっていない"
  }
}

# 国も IP も空にすると、ルールを作らない（海外から急いで開くときの逃げ道）
run "admin_restrict_off" {
  command = plan

  variables {
    admin_allowed_countries = []
  }

  assert {
    condition     = !contains([for rule in aws_wafv2_web_acl.web.rule : rule.name], "admin-restrict")
    error_message = "国も IP も空なのに、管理画面を絞るルールがある"
  }
}

# ロードバランサーは IPv4 だけで受けるので、IPv6 の範囲は受け付けない
run "admin_cidrs_must_be_ipv4" {
  command = plan

  variables {
    admin_allowed_cidrs = ["2001:db8::/32"]
  }

  expect_failures = [var.admin_allowed_cidrs]
}

# WAF が同じ IP からの多すぎるアクセスを止めたら、運営へ知らせる（設計判断 183）。
# アラームの数える指標の名前が、WAF とそのルールの指標の名前とそろっている（ずれると、止めても知らせない）
run "waf_rate_limit_alarm" {
  command = plan

  assert {
    condition     = aws_cloudwatch_metric_alarm.waf_rate_limited[0].dimensions["WebACL"] == aws_wafv2_web_acl.web.visibility_config[0].metric_name
    error_message = "アラームが、この WAF の指標を数えていない"
  }
  assert {
    condition     = aws_cloudwatch_metric_alarm.waf_rate_limited[0].dimensions["Rule"] == one([for rule in aws_wafv2_web_acl.web.rule : rule if rule.name == "rate-limit"]).visibility_config[0].metric_name
    error_message = "アラームが、同じ IP からの多すぎるアクセスを止めるルールの指標を数えていない"
  }
  assert {
    condition     = aws_cloudwatch_metric_alarm.waf_rate_limited[0].dimensions["Region"] == "ap-northeast-1"
    error_message = "アラームが、WAF のある地域の指標を数えていない"
  }
  assert {
    condition = alltrue([
      aws_cloudwatch_metric_alarm.waf_rate_limited[0].namespace == "AWS/WAFV2",
      aws_cloudwatch_metric_alarm.waf_rate_limited[0].metric_name == "BlockedRequests",
      aws_cloudwatch_metric_alarm.waf_rate_limited[0].threshold == 1,
      aws_cloudwatch_metric_alarm.waf_rate_limited[0].treat_missing_data == "notBreaching",
    ])
    error_message = "止めた数が1回でもあれば知らせ、止めていない間（値がない間）は正常とする形になっていない"
  }
}

# Supabase の secret キー（設計判断 152）：分ける前は、どの部品も画面と同じ鍵を使う。入れ物は先に作っておく
# （値を入れてから分けるため）
run "supabase_secret_keys_shared_until_separated" {
  command = plan

  assert {
    condition = alltrue([
      for key in ["supabase_secret_key", "supabase_secret_key_worker", "supabase_secret_key_backup"] :
      contains(keys(aws_secretsmanager_secret.app), key)
    ])
    error_message = "ワーカー用とバックアップ用の secret キーの入れ物を、先に作っていない"
  }
  assert {
    condition = alltrue([
      for definitions in [
        aws_ecs_task_definition.web.container_definitions,
        aws_ecs_task_definition.worker.container_definitions,
        aws_ecs_task_definition.batch.container_definitions,
        aws_ecs_task_definition.backup[0].container_definitions,
        ] : one([
          for secret in jsondecode(definitions)[0].secrets : secret.valueFrom if secret.name == "SUPABASE_SECRET_KEY"
      ]) == aws_secretsmanager_secret.app["supabase_secret_key"].arn
    ])
    error_message = "分ける前なのに、画面と違う鍵（まだ値のない入れ物）を使う部品がある"
  }
}

# 分けたら、画面・ワーカーと日次バッチ・バックアップが、それぞれの鍵だけを読む
run "supabase_secret_keys_separated" {
  command = plan

  variables {
    separate_supabase_secret_keys = true
  }

  assert {
    condition = one([
      for secret in jsondecode(aws_ecs_task_definition.web.container_definitions)[0].secrets : secret.valueFrom if secret.name == "SUPABASE_SECRET_KEY"
    ]) == aws_secretsmanager_secret.app["supabase_secret_key"].arn
    error_message = "画面が、画面用の鍵を使っていない"
  }
  assert {
    condition = alltrue([
      for definitions in [
        aws_ecs_task_definition.worker.container_definitions,
        aws_ecs_task_definition.batch.container_definitions,
        ] : one([
          for secret in jsondecode(definitions)[0].secrets : secret.valueFrom if secret.name == "SUPABASE_SECRET_KEY"
      ]) == aws_secretsmanager_secret.app["supabase_secret_key_worker"].arn
    ])
    error_message = "ワーカーと日次バッチが、ワーカー用の鍵を使っていない"
  }
  assert {
    condition = one([
      for secret in jsondecode(aws_ecs_task_definition.backup[0].container_definitions)[0].secrets : secret.valueFrom if secret.name == "SUPABASE_SECRET_KEY"
    ]) == aws_secretsmanager_secret.app["supabase_secret_key_backup"].arn
    error_message = "バックアップが、バックアップ用の鍵を使っていない"
  }
  # 実行のロールは、自分の部品の鍵しか読めない
  assert {
    condition = (
      contains(data.aws_iam_policy_document.execution_secrets["web"].statement[0].resources, aws_secretsmanager_secret.app["supabase_secret_key"].arn)
      && !contains(data.aws_iam_policy_document.execution_secrets["web"].statement[0].resources, aws_secretsmanager_secret.app["supabase_secret_key_worker"].arn)
      && !contains(data.aws_iam_policy_document.execution_secrets["web"].statement[0].resources, aws_secretsmanager_secret.app["supabase_secret_key_backup"].arn)
    )
    error_message = "画面の実行のロールが、ほかの部品の鍵を読める"
  }
  assert {
    condition = (
      contains(data.aws_iam_policy_document.execution_secrets["worker"].statement[0].resources, aws_secretsmanager_secret.app["supabase_secret_key_worker"].arn)
      && !contains(data.aws_iam_policy_document.execution_secrets["worker"].statement[0].resources, aws_secretsmanager_secret.app["supabase_secret_key"].arn)
    )
    error_message = "ワーカーの実行のロールが、画面の鍵を読める（または自分の鍵を読めない）"
  }
  assert {
    condition = (
      contains(data.aws_iam_policy_document.execution_secrets["backup"].statement[0].resources, aws_secretsmanager_secret.app["supabase_secret_key_backup"].arn)
      && !contains(data.aws_iam_policy_document.execution_secrets["backup"].statement[0].resources, aws_secretsmanager_secret.app["supabase_secret_key"].arn)
    )
    error_message = "バックアップの実行のロールが、画面の鍵を読める（または自分の鍵を読めない）"
  }
}

# デプロイのロール（github.tf）は、このリポジトリの main の、デプロイのワークフロー（deploy-aws.yml）のジョブの
# トークンだけで取れる（設計判断 231）。subject はブランチまでで、どのワークフローかを見ないので、ワークフローも条件に入れる
run "github_deploy_role_trusts_deploy_workflow_only" {
  command = plan

  assert {
    condition = (
      length(data.aws_iam_policy_document.github_assume.statement) == 1
      && toset(data.aws_iam_policy_document.github_assume.statement[0].actions) == toset(["sts:AssumeRoleWithWebIdentity"])
    )
    error_message = "デプロイのロールの信頼が、OIDC のトークンで入る1つの文になっていない"
  }
  assert {
    condition = length(data.aws_iam_policy_document.github_assume.statement[0].condition) == 3 && alltrue([
      for expected in [
        { variable = "token.actions.githubusercontent.com:aud", value = "sts.amazonaws.com" },
        { variable = "token.actions.githubusercontent.com:sub", value = "repo:shunshun0904@25298659/sakini@1468711743:ref:refs/heads/main" },
        { variable = "token.actions.githubusercontent.com:job_workflow_ref", value = "shunshun0904/sakini/.github/workflows/deploy-aws.yml@refs/heads/main" },
      ] :
      anytrue([
        for condition in data.aws_iam_policy_document.github_assume.statement[0].condition :
        condition.test == "StringEquals" && condition.variable == expected.variable && length(condition.values) == 1 && contains(condition.values, expected.value)
      ])
    ])
    error_message = "デプロイのロールを、main のデプロイのワークフロー（deploy-aws.yml）のジョブのほかのトークンでも取れる"
  }
}

# main のほかのブランチのワークフローを許す値は受け付けない
run "github_deploy_workflow_ref_must_be_main" {
  command = plan

  variables {
    github_deploy_workflow_ref = "shunshun0904/sakini/.github/workflows/deploy-aws.yml@refs/heads/feature"
  }

  expect_failures = [var.github_deploy_workflow_ref]
}
