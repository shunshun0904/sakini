# 手元の診断（設計判断 115）を受けた守り：ロードバランサーのアクセスの記録と、VPC の既定のセキュリティグループ。
# 構成とリスクの資料から選んだ守り：コンテナの根のファイルシステムを読み取り専用にする（設計判断 149）。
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
