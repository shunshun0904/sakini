# 通してよい通信だけを開ける。
#   インターネット → ロードバランサー（443、80 は 443 へ転送）
#   ロードバランサー → 画面（3000）
#   画面 → ワーカーの内部API（8080。VPC の中だけ。インターネットからは届かない）
#   画面・ワーカー・日次バッチ → インターネット（443：Supabase・Claude API・Stripe・Sentry・AWS の API、
#   465：SES の SMTP）
#   毎晩のバックアップ → インターネット（443 と、Supabase の DB の接続プーラーの 5432。backup.tf）
# VPC の DNS（Amazon が用意するもの）への問い合わせは、セキュリティグループの対象外

resource "aws_security_group" "alb" {
  name        = "${local.name}-alb"
  description = "Public load balancer for the web app"
  vpc_id      = aws_vpc.main.id
  tags        = { Name = "${local.name}-alb" }
}

resource "aws_vpc_security_group_ingress_rule" "alb_https" {
  security_group_id = aws_security_group.alb.id
  description       = "HTTPS from the internet"
  cidr_ipv4         = "0.0.0.0/0"
  from_port         = 443
  to_port           = 443
  ip_protocol       = "tcp"
}

resource "aws_vpc_security_group_ingress_rule" "alb_http" {
  security_group_id = aws_security_group.alb.id
  description       = "HTTP from the internet (redirected to HTTPS)"
  cidr_ipv4         = "0.0.0.0/0"
  from_port         = 80
  to_port           = 80
  ip_protocol       = "tcp"
}

resource "aws_vpc_security_group_egress_rule" "alb_to_web" {
  security_group_id            = aws_security_group.alb.id
  description                  = "To the web tasks"
  referenced_security_group_id = aws_security_group.web.id
  from_port                    = 3000
  to_port                      = 3000
  ip_protocol                  = "tcp"
}

resource "aws_security_group" "web" {
  name        = "${local.name}-web"
  description = "Web app tasks (Next.js)"
  vpc_id      = aws_vpc.main.id
  tags        = { Name = "${local.name}-web" }
}

resource "aws_vpc_security_group_ingress_rule" "web_from_alb" {
  security_group_id            = aws_security_group.web.id
  description                  = "From the load balancer"
  referenced_security_group_id = aws_security_group.alb.id
  from_port                    = 3000
  to_port                      = 3000
  ip_protocol                  = "tcp"
}

resource "aws_vpc_security_group_egress_rule" "web_to_worker" {
  security_group_id            = aws_security_group.web.id
  description                  = "To the worker internal API"
  referenced_security_group_id = aws_security_group.worker.id
  from_port                    = 8080
  to_port                      = 8080
  ip_protocol                  = "tcp"
}

resource "aws_security_group" "worker" {
  name        = "${local.name}-worker"
  description = "Worker internal API tasks (only from the web tasks)"
  vpc_id      = aws_vpc.main.id
  tags        = { Name = "${local.name}-worker" }
}

resource "aws_vpc_security_group_ingress_rule" "worker_from_web" {
  security_group_id            = aws_security_group.worker.id
  description                  = "From the web tasks"
  referenced_security_group_id = aws_security_group.web.id
  from_port                    = 8080
  to_port                      = 8080
  ip_protocol                  = "tcp"
}

resource "aws_security_group" "batch" {
  name        = "${local.name}-batch"
  description = "Daily matching batch tasks (no inbound)"
  vpc_id      = aws_vpc.main.id
  tags        = { Name = "${local.name}-batch" }
}

# 画面・ワーカー・日次バッチから外への通信（HTTPS と SES の SMTP だけ）
locals {
  egress_groups = {
    web    = aws_security_group.web.id
    worker = aws_security_group.worker.id
    batch  = aws_security_group.batch.id
  }
}

resource "aws_vpc_security_group_egress_rule" "https_out" {
  for_each          = local.egress_groups
  security_group_id = each.value
  description       = "HTTPS to Supabase, Claude API, Stripe, Sentry and AWS APIs"
  cidr_ipv4         = "0.0.0.0/0"
  from_port         = 443
  to_port           = 443
  ip_protocol       = "tcp"
}

resource "aws_vpc_security_group_egress_rule" "smtp_out" {
  for_each          = local.egress_groups
  security_group_id = each.value
  description       = "SMTP over TLS to Amazon SES"
  cidr_ipv4         = "0.0.0.0/0"
  from_port         = 465
  to_port           = 465
  ip_protocol       = "tcp"
}
