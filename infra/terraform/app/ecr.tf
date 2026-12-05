# コンテナのイメージの置き場所。デプロイのたびに、コミットのタグ（不変）と main のタグ（動かす版）を載せる。
# main 以外のタグは上書きできない（同じタグに別のイメージを載せて差し替えられないようにする）。
# migrate は、デプロイの前に本番の DB にマイグレーションを当てるタスクのイメージ（migrate.tf。設計判断 199）

locals {
  repositories = toset(["web", "worker", "migrate"])
}

resource "aws_ecr_repository" "app" {
  for_each             = local.repositories
  name                 = "${var.project}/${each.key}"
  image_tag_mutability = "IMMUTABLE_WITH_EXCLUSION"

  image_tag_mutability_exclusion_filter {
    filter      = var.image_tag
    filter_type = "WILDCARD"
  }

  # 載せたときに、既知の脆弱性を調べる
  image_scanning_configuration {
    scan_on_push = true
  }

  encryption_configuration {
    encryption_type = "AES256"
  }
}

# 古いイメージは、新しい30個を残して消す
resource "aws_ecr_lifecycle_policy" "app" {
  for_each   = aws_ecr_repository.app
  repository = each.value.name
  policy = jsonencode({
    rules = [{
      rulePriority = 1
      description  = "Keep the latest 30 images"
      selection = {
        tagStatus   = "any"
        countType   = "imageCountMoreThan"
        countNumber = 30
      }
      action = { type = "expire" }
    }]
  })
}
