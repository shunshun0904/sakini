# 日次バッチの AI どうしの発言で考える量（設計判断 219・222）：日次バッチのタスクにだけ渡し、ワーカーの常駐のサービス
# （サンプル会話。画面がワーカーを待つのは60秒まで）には渡さない。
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

run "batch_thinking_high_by_default" {
  command = plan

  assert {
    condition = [
      for env in jsondecode(aws_ecs_task_definition.batch.container_definitions)[0].environment : env.value
      if env.name == "AGENT_THINKING"
    ] == ["high"]
    error_message = "日次バッチに、発言で考える量 high を渡していない"
  }
  assert {
    condition = length([
      for env in jsondecode(aws_ecs_task_definition.worker.container_definitions)[0].environment : env
      if env.name == "AGENT_THINKING"
    ]) == 0
    error_message = "ワーカーの常駐のサービス（サンプル会話）に、発言で考える量を渡している"
  }
  # 日次バッチには、ワーカーと同じ設定（会話エンジン・指示の版・本番の目印など）も今までどおり渡す
  assert {
    condition = alltrue([
      for env in jsondecode(aws_ecs_task_definition.worker.container_definitions)[0].environment : contains([
        for batch_env in jsondecode(aws_ecs_task_definition.batch.container_definitions)[0].environment : batch_env.value
        if batch_env.name == env.name
      ], env.value)
    ])
    error_message = "日次バッチに、ワーカーと同じ設定の一部を渡していない"
  }
}

run "batch_thinking_off" {
  command = plan

  variables {
    batch_agent_thinking = "off"
  }

  assert {
    condition = [
      for env in jsondecode(aws_ecs_task_definition.batch.container_definitions)[0].environment : env.value
      if env.name == "AGENT_THINKING"
    ] == ["off"]
    error_message = "日次バッチの発言で考える量を off に戻せない"
  }
}

# 前の本番（2026-12-08〜10）の xhigh にも戻せる
run "batch_thinking_xhigh" {
  command = plan

  variables {
    batch_agent_thinking = "xhigh"
  }

  assert {
    condition = [
      for env in jsondecode(aws_ecs_task_definition.batch.container_definitions)[0].environment : env.value
      if env.name == "AGENT_THINKING"
    ] == ["xhigh"]
    error_message = "日次バッチの発言で考える量を xhigh にできない"
  }
}

# max は1晩が長すぎる（評価で1件 約15分）ので、本番では選べない
run "batch_thinking_rejects_max" {
  command = plan

  variables {
    batch_agent_thinking = "max"
  }

  expect_failures = [var.batch_agent_thinking]
}
