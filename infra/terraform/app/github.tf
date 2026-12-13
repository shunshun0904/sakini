# GitHub Actions からのデプロイ：鍵を置かず、OIDC で一時的な権限をもらう。
# このリポジトリの main ブランチの、デプロイのワークフロー（.github/workflows/deploy-aws.yml）のジョブだけが使える
# （main のほかのワークフローのトークンでは入れない。設計判断 231）。
# できるのは、イメージを載せること、マイグレーションのタスク（migrate.tf）を動かして結果を読むこと、
# ECS のサービスを入れ替えることだけ（構成は変えられない。DB の接続先の秘密も読めない）

resource "aws_iam_openid_connect_provider" "github" {
  count          = var.create_github_oidc_provider ? 1 : 0
  url            = "https://token.actions.githubusercontent.com"
  client_id_list = ["sts.amazonaws.com"]
}

data "aws_iam_openid_connect_provider" "github" {
  count = var.create_github_oidc_provider ? 0 : 1
  url   = "https://token.actions.githubusercontent.com"
}

locals {
  github_oidc_provider_arn = var.create_github_oidc_provider ? aws_iam_openid_connect_provider.github[0].arn : data.aws_iam_openid_connect_provider.github[0].arn
}

data "aws_iam_policy_document" "github_assume" {
  statement {
    actions = ["sts:AssumeRoleWithWebIdentity"]
    principals {
      type        = "Federated"
      identifiers = [local.github_oidc_provider_arn]
    }
    condition {
      test     = "StringEquals"
      variable = "token.actions.githubusercontent.com:aud"
      values   = ["sts.amazonaws.com"]
    }
    condition {
      test     = "StringEquals"
      variable = "token.actions.githubusercontent.com:sub"
      values   = [var.github_oidc_subject]
    }
    # subject はブランチまでで、どのワークフローかを見ない。評価のワークフローのように、ダウンロードしたコードを
    # 動かすワークフローのトークンで入れないよう、トークンを取ったジョブのワークフローも見る（設計判断 231）
    condition {
      test     = "StringEquals"
      variable = "token.actions.githubusercontent.com:job_workflow_ref"
      values   = [var.github_deploy_workflow_ref]
    }
  }
}

resource "aws_iam_role" "github_deploy" {
  name                 = "${local.name}-github-deploy"
  assume_role_policy   = data.aws_iam_policy_document.github_assume.json
  max_session_duration = 3600
}

data "aws_iam_policy_document" "github_deploy" {
  statement {
    sid       = "EcrLogin"
    actions   = ["ecr:GetAuthorizationToken"]
    resources = ["*"]
  }

  statement {
    sid = "EcrPush"
    actions = [
      "ecr:BatchCheckLayerAvailability",
      "ecr:BatchGetImage",
      "ecr:CompleteLayerUpload",
      "ecr:DescribeImages",
      "ecr:InitiateLayerUpload",
      "ecr:PutImage",
      "ecr:UploadLayerPart",
    ]
    resources = [for repo in aws_ecr_repository.app : repo.arn]
  }

  # サービスとタスク定義の ARN は、それらを参照せず名前（ecs.tf の local.service_name・task_family）から組み立てる
  # （参照すると、画面やワーカーの設定を変えてサービスを入れ替えるたびに、この権限が中身は同じまま plan に出る）
  statement {
    sid     = "EcsDeploy"
    actions = ["ecs:UpdateService", "ecs:DescribeServices"]
    resources = [
      for service in [local.service_name.web, local.service_name.worker] :
      "arn:${local.partition}:ecs:${var.region}:${local.account_id}:service/${aws_ecs_cluster.main.name}/${service}"
    ]
  }

  # 画面とワーカーを入れ替える前に、マイグレーションのタスクを動かす（このクラスターで、このタスク定義だけ。設計判断 199）
  statement {
    sid       = "RunMigrateTask"
    actions   = ["ecs:RunTask"]
    resources = ["arn:${local.partition}:ecs:${var.region}:${local.account_id}:task-definition/${local.task_family.migrate}:*"]
    condition {
      test     = "ArnEquals"
      variable = "ecs:cluster"
      values   = [aws_ecs_cluster.main.arn]
    }
  }

  # タスクが終わるのを待ち、時間を超えたら止める
  statement {
    sid       = "WatchMigrateTask"
    actions   = ["ecs:DescribeTasks", "ecs:StopTask"]
    resources = ["arn:${local.partition}:ecs:${var.region}:${local.account_id}:task/${aws_ecs_cluster.main.name}/*"]
  }

  # タスクに渡すのは、DB の接続先だけを読める実行のロール（タスクのロールはない）
  statement {
    sid       = "PassMigrateRole"
    actions   = ["iam:PassRole"]
    resources = [aws_iam_role.execution["migrate"].arn]
    condition {
      test     = "StringEquals"
      variable = "iam:PassedToService"
      values   = ["ecs-tasks.amazonaws.com"]
    }
  }

  # 結果をワークフローのログに写す（マイグレーションのログだけ）
  statement {
    sid       = "ReadMigrateLogs"
    actions   = ["logs:GetLogEvents"]
    resources = ["${aws_cloudwatch_log_group.app["migrate"].arn}:log-stream:*"]
  }
}

resource "aws_iam_role_policy" "github_deploy" {
  name   = "deploy-images"
  role   = aws_iam_role.github_deploy.id
  policy = data.aws_iam_policy_document.github_deploy.json
}
