# iPhone への通知（設計判断 252）：既定では秘密を作らず、どのタスクにも渡さない。有効にしたら、署名の鍵の入れ物を作り、
# 画面・日次バッチ（10分ごとの知らせも同じタスク定義）だけに渡す。
# AWS にはつながず、模擬のプロバイダーで確かめる（hardening.tftest.hcl と同じ模擬）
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

run "web_push_off_by_default" {
  command = plan

  assert {
    condition     = !contains(keys(aws_secretsmanager_secret.app), "vapid_private_key")
    error_message = "使わないのに、署名の鍵の入れ物を作っている"
  }

  assert {
    condition     = !contains([for secret in jsondecode(aws_ecs_task_definition.web.container_definitions)[0].secrets : secret.name], "VAPID_PRIVATE_KEY")
    error_message = "画面に署名の鍵を渡している（値がないと起動できない）"
  }

  assert {
    condition     = !contains([for secret in jsondecode(aws_ecs_task_definition.batch.container_definitions)[0].secrets : secret.name], "VAPID_PRIVATE_KEY")
    error_message = "日次バッチに署名の鍵を渡している（値がないと起動できない）"
  }

  assert {
    condition     = !contains([for secret in jsondecode(aws_ecs_task_definition.worker.container_definitions)[0].secrets : secret.name], "VAPID_PRIVATE_KEY")
    error_message = "通知を送らないワーカーの内部API に、署名の鍵を渡している"
  }
}

run "web_push_enabled" {
  command = plan

  variables {
    web_push_enabled = true
  }

  assert {
    condition     = contains(keys(aws_secretsmanager_secret.app), "vapid_private_key")
    error_message = "署名の鍵の入れ物を作っていない"
  }

  assert {
    condition     = contains([for secret in jsondecode(aws_ecs_task_definition.web.container_definitions)[0].secrets : secret.name], "VAPID_PRIVATE_KEY")
    error_message = "画面に署名の鍵を渡していない"
  }

  assert {
    condition     = contains([for secret in jsondecode(aws_ecs_task_definition.batch.container_definitions)[0].secrets : secret.name], "VAPID_PRIVATE_KEY")
    error_message = "日次バッチに署名の鍵を渡していない"
  }

  assert {
    condition     = !contains([for secret in jsondecode(aws_ecs_task_definition.worker.container_definitions)[0].secrets : secret.name], "VAPID_PRIVATE_KEY")
    error_message = "通知を送らないワーカーの内部API に、署名の鍵を渡している"
  }
}
