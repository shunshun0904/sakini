# www.<ドメイン> の転送（設計判断 111）。AWS にはつながず、模擬のプロバイダーで、作られるものを確かめる
mock_provider "aws" {
  # AWS のプロバイダーが形を確かめる値（権限の文書の JSON と ARN の区分）は、形の正しい値にする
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
  override_data {
    target = data.aws_availability_zones.available
    values = { names = ["ap-northeast-1a", "ap-northeast-1c", "ap-northeast-1d"] }
  }
}

variables {
  domain_name      = "sakini.example.jp"
  route53_zone_id  = "Z0123456789ABCDEFGHIJ"
  supabase_url     = "https://example.supabase.co"
  mail_operator_to = "ops@example.jp"
}

run "www_redirect_on" {
  command = plan

  # 本物のプロバイダーは、証明書の確認に使う名前を計画のときに決める。模擬ではそれを与える
  # （ARN は、ロードバランサーの受け口が形を確かめるので、形の正しい値にする）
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
        {
          domain_name           = "www.sakini.example.jp"
          resource_record_name  = "_b.www.sakini.example.jp."
          resource_record_type  = "CNAME"
          resource_record_value = "_b.acm-validations.aws."
        },
      ]
    }
  }

  assert {
    condition     = aws_acm_certificate.web.subject_alternative_names == toset(["www.sakini.example.jp"])
    error_message = "証明書に www が入っていない"
  }
  assert {
    condition     = length(aws_route53_record.cert_validation) == 2
    error_message = "証明書の確認のレコードが、ドメインと www の2つでない"
  }
  assert {
    condition     = aws_route53_record.www[0].name == "www.sakini.example.jp"
    error_message = "www の A レコードがない"
  }
  assert {
    condition     = one(aws_lb_listener_rule.www_redirect[0].condition).host_header[0].values == toset(["www.sakini.example.jp"])
    error_message = "www の転送の条件が違う"
  }
  assert {
    condition     = one(one(aws_lb_listener_rule.www_redirect[0].action).redirect).host == "sakini.example.jp"
    error_message = "転送先がドメインになっていない"
  }
  assert {
    condition     = one(one(aws_lb_listener_rule.www_redirect[0].action).redirect).status_code == "HTTP_301"
    error_message = "転送が 301 になっていない"
  }
}

run "www_redirect_off" {
  command = plan

  variables {
    redirect_www = false
  }

  # www を使わないときは、証明書の確認に使う名前はドメインの1つだけ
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

  assert {
    condition     = length(aws_acm_certificate.web.subject_alternative_names) == 0
    error_message = "www を使わないのに証明書に入っている"
  }
  assert {
    condition     = length(aws_route53_record.www) == 0 && length(aws_lb_listener_rule.www_redirect) == 0
    error_message = "www を使わないのに転送を作っている"
  }
}
