# 画面からワーカーの内部API への1回の要求を、間の Service Connect が待つ時間（設計判断 165）。
# 指定しないと15秒で切れ、サンプル会話（20〜33秒）が毎回失敗していた。
# AWS にはつながず、模擬のプロバイダーで、作られるものを確かめる（search_console.tftest.hcl と同じ模擬）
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

run "worker_request_timeout_default" {
  command = plan

  assert {
    condition = try(one([
      for service in one(aws_ecs_service.worker.service_connect_configuration).service :
      one(service.timeout).per_request_timeout_seconds
    ]), null) == 120
    error_message = "ワーカーへの1回の要求を待つ時間が120秒になっていない（15秒のままだと、サンプル会話が毎回切れる）"
  }
}

# 画面が待つ60秒（apps/web/src/lib/worker.ts）以下にすると、画面より先に切れる
run "worker_request_timeout_must_exceed_web_timeout" {
  command = plan

  variables {
    worker_request_timeout_seconds = 60
  }

  expect_failures = [var.worker_request_timeout_seconds]
}
