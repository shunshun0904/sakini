# 企業サイト（株式会社 Agent Dynamics。設計判断 181）：サキニと同じロードバランサーと画面のタスクで、別のホスト名
# （corporate_domain）の企業サイトを出す。費用を増やさないため、ロードバランサーもタスクも新しく作らない。
# どのホスト名で開いても画面のタスクへ届き、画面（apps/web/src/proxy.ts）が CORPORATE_HOST を見て出し分ける。
# 証明書は本番の証明書と分けて HTTPS の受け口に足す（SNI）。本番の証明書を作り直さずに、付け外しできる

locals {
  corporate_enabled = var.corporate_domain != ""
}

resource "aws_acm_certificate" "corporate" {
  count             = local.corporate_enabled ? 1 : 0
  domain_name       = var.corporate_domain
  validation_method = "DNS"

  lifecycle {
    create_before_destroy = true
  }
}

# 企業サイトの証明書を作らない間（corporate_domain が空）は、確認のレコードも作らない
resource "aws_route53_record" "corporate_cert_validation" {
  for_each = {
    for option in try(aws_acm_certificate.corporate[0].domain_validation_options, []) : option.domain_name => option
  }
  zone_id         = var.route53_zone_id
  name            = each.value.resource_record_name
  type            = each.value.resource_record_type
  records         = [each.value.resource_record_value]
  ttl             = 300
  allow_overwrite = true
}

resource "aws_acm_certificate_validation" "corporate" {
  count                   = local.corporate_enabled ? 1 : 0
  certificate_arn         = aws_acm_certificate.corporate[0].arn
  validation_record_fqdns = [for record in aws_route53_record.corporate_cert_validation : record.fqdn]
}

# HTTPS の受け口に、企業サイトの証明書を足す。ブラウザが送るホスト名（SNI）を見て、ロードバランサーが証明書を選ぶ
resource "aws_lb_listener_certificate" "corporate" {
  count           = local.corporate_enabled ? 1 : 0
  listener_arn    = aws_lb_listener.https.arn
  certificate_arn = aws_acm_certificate_validation.corporate[0].certificate_arn
}

resource "aws_route53_record" "corporate" {
  count   = local.corporate_enabled ? 1 : 0
  zone_id = var.route53_zone_id
  name    = var.corporate_domain
  type    = "A"

  alias {
    name                   = aws_lb.web.dns_name
    zone_id                = aws_lb.web.zone_id
    evaluate_target_health = true
  }

  # 証明書を受け口に付けてから、名前を引けるようにする（先に引けると、本番の証明書が返って警告が出る）
  depends_on = [aws_lb_listener_certificate.corporate]
}
