# WAF：ロードバランサーの前で、よくある攻撃と、同じ IP からの多すぎるアクセスを止める。
# 止めたものは CloudWatch Logs に残す（Cookie と Authorization はログに書かない）

locals {
  managed_rule_groups = {
    # 悪い評判の IP（Amazon の脅威情報）
    "aws-ip-reputation" = { priority = 10, name = "AWSManagedRulesAmazonIpReputationList" }
    # よくある攻撃（XSS・ファイルの読み出し など）
    "aws-common" = { priority = 20, name = "AWSManagedRulesCommonRuleSet" }
    # 既知の悪い入力（Log4j など）
    "aws-known-bad-inputs" = { priority = 30, name = "AWSManagedRulesKnownBadInputsRuleSet" }
  }

  # 管理画面（運営の画面と API、運営者の二要素認証の画面）は、決めた国と IP からだけ開ける（設計判断 150）。
  # 道を書き換えて逃れられないよう、URL の符号を戻し、余分な「/」や「./」を除き、小文字にしてから比べる
  admin_path_regex      = "^/(admin|api/admin|operator)(/|$)"
  admin_limit_countries = length(var.admin_allowed_countries) > 0
  admin_limit_ips       = length(var.admin_allowed_cidrs) > 0

  # CloudWatch の指標の名前。連続アクセスを止めたことを知らせるアラームが、同じ名前で数える（alerts.tf。設計判断 183）
  waf_web_metric        = "${local.name}-web"
  waf_rate_limit_metric = "${local.name}-rate-limit"
}

resource "aws_wafv2_ip_set" "admin" {
  count              = local.admin_limit_ips ? 1 : 0
  name               = "${local.name}-admin-allowed"
  description        = "Addresses allowed to open the admin pages"
  scope              = "REGIONAL"
  ip_address_version = "IPV4"
  addresses          = var.admin_allowed_cidrs
}

resource "aws_wafv2_web_acl" "web" {
  name  = "${local.name}-web"
  scope = "REGIONAL"

  default_action {
    allow {}
  }

  rule {
    name     = "rate-limit"
    priority = 0

    action {
      block {}
    }

    statement {
      rate_based_statement {
        limit                 = var.waf_rate_limit
        aggregate_key_type    = "IP"
        evaluation_window_sec = 300
      }
    }

    visibility_config {
      cloudwatch_metrics_enabled = true
      metric_name                = local.waf_rate_limit_metric
      sampled_requests_enabled   = true
    }
  }

  # 管理画面への、決めた国・IP の外からのアクセスを止める（上の locals。国と IP のどちらも空なら、このルールは作らない）
  dynamic "rule" {
    for_each = local.admin_limit_countries || local.admin_limit_ips ? [1] : []
    content {
      name     = "admin-restrict"
      priority = 5

      action {
        block {}
      }

      statement {
        and_statement {
          statement {
            regex_match_statement {
              regex_string = local.admin_path_regex
              field_to_match {
                uri_path {}
              }
              text_transformation {
                priority = 0
                type     = "URL_DECODE"
              }
              text_transformation {
                priority = 1
                type     = "NORMALIZE_PATH"
              }
              text_transformation {
                priority = 2
                type     = "LOWERCASE"
              }
            }
          }
          statement {
            # 国と IP の両方で絞るときは、どちらかに外れたら止める
            dynamic "or_statement" {
              for_each = local.admin_limit_countries && local.admin_limit_ips ? [1] : []
              content {
                statement {
                  not_statement {
                    statement {
                      geo_match_statement {
                        country_codes = var.admin_allowed_countries
                      }
                    }
                  }
                }
                statement {
                  not_statement {
                    statement {
                      ip_set_reference_statement {
                        arn = aws_wafv2_ip_set.admin[0].arn
                      }
                    }
                  }
                }
              }
            }
            # 片方だけで絞るときは、それに外れたら止める
            dynamic "not_statement" {
              for_each = local.admin_limit_countries != local.admin_limit_ips ? [1] : []
              content {
                statement {
                  dynamic "geo_match_statement" {
                    for_each = local.admin_limit_countries ? [1] : []
                    content {
                      country_codes = var.admin_allowed_countries
                    }
                  }
                  dynamic "ip_set_reference_statement" {
                    for_each = local.admin_limit_ips ? [1] : []
                    content {
                      arn = aws_wafv2_ip_set.admin[0].arn
                    }
                  }
                }
              }
            }
          }
        }
      }

      visibility_config {
        cloudwatch_metrics_enabled = true
        metric_name                = "${local.name}-admin-restrict"
        sampled_requests_enabled   = true
      }
    }
  }

  dynamic "rule" {
    for_each = local.managed_rule_groups
    content {
      name     = rule.key
      priority = rule.value.priority

      override_action {
        none {}
      }

      statement {
        managed_rule_group_statement {
          vendor_name = "AWS"
          name        = rule.value.name

          # Stripe の Webhook などの大きめの本文（8KB 超）を止めないよう、本文の大きさの決まりは数えるだけにする
          dynamic "rule_action_override" {
            for_each = rule.value.name == "AWSManagedRulesCommonRuleSet" ? ["SizeRestrictions_BODY"] : []
            content {
              name = rule_action_override.value
              action_to_use {
                count {}
              }
            }
          }
        }
      }

      visibility_config {
        cloudwatch_metrics_enabled = true
        metric_name                = "${local.name}-${rule.key}"
        sampled_requests_enabled   = true
      }
    }
  }

  visibility_config {
    cloudwatch_metrics_enabled = true
    metric_name                = local.waf_web_metric
    sampled_requests_enabled   = true
  }
}

resource "aws_wafv2_web_acl_association" "web" {
  resource_arn = aws_lb.web.arn
  web_acl_arn  = aws_wafv2_web_acl.web.arn
}

# WAF のログのロググループは名前が aws-waf-logs- で始まる決まり
resource "aws_cloudwatch_log_group" "waf" {
  name              = "aws-waf-logs-${local.name}"
  retention_in_days = var.log_retention_days
}

# WAF がロググループに書けるようにする（ログの配信の仕組みに、このロググループへの書き込みを許す）
data "aws_iam_policy_document" "waf_logs" {
  statement {
    principals {
      type        = "Service"
      identifiers = ["delivery.logs.amazonaws.com"]
    }
    actions   = ["logs:CreateLogStream", "logs:PutLogEvents"]
    resources = ["${aws_cloudwatch_log_group.waf.arn}:*"]
    condition {
      test     = "ArnLike"
      variable = "aws:SourceArn"
      values   = ["arn:${local.partition}:logs:${var.region}:${local.account_id}:*"]
    }
    condition {
      test     = "StringEquals"
      variable = "aws:SourceAccount"
      values   = [local.account_id]
    }
  }
}

resource "aws_cloudwatch_log_resource_policy" "waf" {
  policy_name     = "${local.name}-waf-logs"
  policy_document = data.aws_iam_policy_document.waf_logs.json
}

resource "aws_wafv2_web_acl_logging_configuration" "web" {
  resource_arn            = aws_wafv2_web_acl.web.arn
  log_destination_configs = [aws_cloudwatch_log_group.waf.arn]

  # 既定では、止めたものと数えたものだけを残す（費用と、ログに残る個人の情報を抑える）
  dynamic "logging_filter" {
    for_each = var.waf_log_all_requests ? [] : [1]
    content {
      default_behavior = "DROP"
      filter {
        behavior    = "KEEP"
        requirement = "MEETS_ANY"
        condition {
          action_condition {
            action = "BLOCK"
          }
        }
        condition {
          action_condition {
            action = "COUNT"
          }
        }
      }
    }
  }

  # ログインの Cookie とトークンは残さない
  redacted_fields {
    single_header {
      name = "cookie"
    }
  }
  redacted_fields {
    single_header {
      name = "authorization"
    }
  }

  depends_on = [aws_cloudwatch_log_resource_policy.waf]
}
