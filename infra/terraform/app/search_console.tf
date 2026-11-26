# Google Search Console の「ドメイン」のプロパティの所有権の確認（設計判断 120）。
# ドメインのプロパティは DNS のレコードでしか確かめられない。確かめたあとも、消すと確認が外れるので残す。
# ドメインの直下の TXT は、ほかに使っていない（SPF は mail.、DMARC は _dmarc.）。
# ほかのサービスの確認にも直下の TXT が要るときは、この records に足す（同じ名前の TXT は1組にまとめる）
resource "aws_route53_record" "google_site_verification" {
  count   = var.google_site_verification == "" ? 0 : 1
  zone_id = var.route53_zone_id
  name    = var.domain_name
  type    = "TXT"
  ttl     = 3600
  records = [var.google_site_verification]
}
