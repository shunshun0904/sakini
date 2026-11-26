# Google Search Console の所有権の確認の TXT（設計判断 120）。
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

run "google_site_verification_off" {
  command = plan

  assert {
    condition     = length(aws_route53_record.google_site_verification) == 0
    error_message = "確認の値がないのに、TXT を作っている"
  }
}

run "google_site_verification_on" {
  command = plan

  variables {
    google_site_verification = "google-site-verification=abcDEF123_-xyz"
  }

  assert {
    condition     = aws_route53_record.google_site_verification[0].name == "sakini.example.jp"
    error_message = "TXT がドメインの直下にない"
  }
  assert {
    condition     = aws_route53_record.google_site_verification[0].type == "TXT"
    error_message = "レコードの種類が TXT でない"
  }
  assert {
    condition     = aws_route53_record.google_site_verification[0].records == toset(["google-site-verification=abcDEF123_-xyz"])
    error_message = "TXT の値が、入れた確認の値でない"
  }
}

run "google_site_verification_rejects_other_values" {
  command = plan

  variables {
    google_site_verification = "abc123"
  }

  expect_failures = [var.google_site_verification]
}
