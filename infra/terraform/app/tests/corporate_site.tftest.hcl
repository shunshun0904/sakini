# 企業サイト（設計判断 181）。同じロードバランサーに、別のホスト名の証明書と A レコードを足す。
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

run "corporate_site_off" {
  command = plan

  assert {
    condition     = length(aws_acm_certificate.corporate) == 0 && length(aws_route53_record.corporate_cert_validation) == 0
    error_message = "企業サイトのホスト名が空なのに、証明書を作っている"
  }
  assert {
    condition     = length(aws_lb_listener_certificate.corporate) == 0 && length(aws_route53_record.corporate) == 0
    error_message = "企業サイトのホスト名が空なのに、受け口の証明書か A レコードを作っている"
  }
  assert {
    condition     = output.corporate_url == null
    error_message = "企業サイトのホスト名が空なのに、URL を出している"
  }
}

run "corporate_site_on" {
  command = plan

  variables {
    corporate_domain = "corp.sakini.example.jp"
  }

  # 本物のプロバイダーは、証明書の確認に使う名前を計画のときに決める。模擬ではそれを与える
  override_resource {
    target          = aws_acm_certificate.corporate
    override_during = plan
    values = {
      arn = "arn:aws:acm:ap-northeast-1:123456789012:certificate/11111111-1111-1111-1111-111111111111"
      domain_validation_options = [
        {
          domain_name           = "corp.sakini.example.jp"
          resource_record_name  = "_c.corp.sakini.example.jp."
          resource_record_type  = "CNAME"
          resource_record_value = "_c.acm-validations.aws."
        },
      ]
    }
  }

  assert {
    condition     = aws_acm_certificate.corporate[0].domain_name == "corp.sakini.example.jp"
    error_message = "企業サイトの証明書のホスト名が違う"
  }
  assert {
    condition     = length(aws_route53_record.corporate_cert_validation) == 1
    error_message = "企業サイトの証明書の確認のレコードが1つでない"
  }
  assert {
    condition     = length(aws_lb_listener_certificate.corporate) == 1
    error_message = "企業サイトの証明書を、HTTPS の受け口に足していない"
  }
  assert {
    condition     = aws_route53_record.corporate[0].name == "corp.sakini.example.jp" && aws_route53_record.corporate[0].type == "A"
    error_message = "企業サイトの A レコードがない"
  }
  assert {
    condition     = aws_acm_certificate.web.domain_name == "sakini.example.jp" && length(aws_acm_certificate.web.subject_alternative_names) == 0
    error_message = "本番の証明書が変わっている（企業サイトは別の証明書にする）"
  }
  assert {
    condition     = output.corporate_url == "https://corp.sakini.example.jp"
    error_message = "企業サイトの URL が違う"
  }
}

run "corporate_site_rejects_other_zones" {
  command = plan

  variables {
    corporate_domain = "corp.example.com"
  }

  expect_failures = [var.corporate_domain]
}

run "corporate_site_rejects_www" {
  command = plan

  variables {
    corporate_domain = "www.sakini.example.jp"
  }

  expect_failures = [var.corporate_domain]
}

run "corporate_site_rejects_the_domain_itself" {
  command = plan

  variables {
    corporate_domain = "sakini.example.jp"
  }

  expect_failures = [var.corporate_domain]
}
