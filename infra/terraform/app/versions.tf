terraform {
  # S3 の状態の排他（use_lockfile）に 1.10 以降が要る
  required_version = ">= 1.10"
  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 6.74"
    }
  }

  # 状態の置き場所は backend.hcl で渡す（terraform init -backend-config=backend.hcl）。
  # 見本は backend.hcl.example
  backend "s3" {}
}

provider "aws" {
  region = var.region
  default_tags {
    tags = {
      Project     = var.project
      Environment = var.environment
      ManagedBy   = "terraform"
    }
  }
}

data "aws_caller_identity" "current" {}
data "aws_partition" "current" {}

data "aws_availability_zones" "available" {
  state = "available"
}

locals {
  name       = "${var.project}-${var.environment}"
  account_id = data.aws_caller_identity.current.account_id
  partition  = data.aws_partition.current.partition
  # 2つのアベイラビリティゾーンに分けて置く（片方が止まっても動き続ける）
  azs       = slice(data.aws_availability_zones.available.names, 0, 2)
  site_url  = "https://${var.domain_name}"
  mail_from = "Sakini <no-reply@${var.domain_name}>"
}
