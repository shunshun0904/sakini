# ECS（Fargate）：画面（Next.js）、ワーカーの内部API、日次バッチ（ワーカーと同じイメージ）。
# 画面からワーカーへは Service Connect（VPC の中だけの名前 worker）で呼ぶ。ワーカーは公開しない

# 権限（scheduler.tf・github.tf）に書くタスク定義とサービスの名前。権限の data source は、タスク定義やサービスを
# 直に参照せず、この名前から ARN を組み立てる。直に参照すると、それらに変更があるたびに Terraform が data source を
# 読むのを apply まで延ばし、権限が中身は同じまま「書き換え」として plan に出る（日次バッチや画面の設定を変えるたび）
locals {
  task_family = {
    batch     = "${local.name}-batch"
    backup    = "${local.name}-backup"
    age_check = "${local.name}-age-check"
    migrate   = "${local.name}-migrate"
  }
  service_name = {
    web    = "web"
    worker = "worker"
  }
}

resource "aws_ecs_cluster" "main" {
  name = local.name

  setting {
    name  = "containerInsights"
    value = var.container_insights
  }
}

resource "aws_service_discovery_http_namespace" "main" {
  name        = "${local.name}.internal"
  description = "Service Connect namespace for the web app and the worker"
}

locals {
  image = { for key, repo in aws_ecr_repository.app : key => "${repo.repository_url}:${var.image_tag}" }

  secret_refs = {
    SUPABASE_SECRET_KEY   = aws_secretsmanager_secret.app["supabase_secret_key"].arn
    WORKER_SHARED_SECRET  = aws_secretsmanager_secret.app["worker_shared_secret"].arn
    ANTHROPIC_API_KEY     = aws_secretsmanager_secret.app["anthropic_api_key"].arn
    MAIL_SMTP_URL         = aws_secretsmanager_secret.app["mail_smtp_url"].arn
    STRIPE_SECRET_KEY     = aws_secretsmanager_secret.app["stripe_secret_key"].arn
    STRIPE_WEBHOOK_SECRET = aws_secretsmanager_secret.app["stripe_webhook_secret"].arn
    DATABASE_URL          = aws_secretsmanager_secret.app["database_url"].arn
    ACCOUNT_SIGNAL_SECRET = aws_secretsmanager_secret.app["account_signal_secret"].arn
    # 作ったときだけ使う（var.expo_access_token_enabled。設計判断 102）
    EXPO_ACCESS_TOKEN = try(aws_secretsmanager_secret.app["expo_access_token"].arn, null)
    # iPhone への通知の署名の鍵。使うときだけ（var.web_push_enabled。設計判断 252）
    VAPID_PRIVATE_KEY = try(aws_secretsmanager_secret.app["vapid_private_key"].arn, null)
    # 作ったときだけ使う（var.google_play_enabled。設計判断 106）
    GOOGLE_PLAY_SERVICE_ACCOUNT_JSON = try(aws_secretsmanager_secret.app["google_play_service_account"].arn, null)
  }

  # Supabase の secret キーは、部品ごとに分ける（設計判断 152）。分けるまでは、どれも画面と同じ鍵を使う。
  # 日次バッチは、ワーカーと同じ鍵（実行のロールも同じ）
  supabase_secret_key_of = {
    web    = "supabase_secret_key"
    worker = var.separate_supabase_secret_keys ? "supabase_secret_key_worker" : "supabase_secret_key"
    backup = var.separate_supabase_secret_keys ? "supabase_secret_key_backup" : "supabase_secret_key"
  }
  # 部品ごとの秘密の参照（SUPABASE_SECRET_KEY だけが部品で違う）
  task_secret_refs = {
    for task, key in local.supabase_secret_key_of :
    task => merge(local.secret_refs, { SUPABASE_SECRET_KEY = aws_secretsmanager_secret.app[key].arn })
  }

  # 画面：NEXT_PUBLIC_ の値はイメージを作るときに入れる（.github/workflows/deploy-aws.yml）
  web_environment = {
    WORKER_URL       = "http://worker:8080"
    MAIL_TRANSPORT   = "smtp"
    MAIL_FROM        = local.mail_from
    MAIL_OPERATOR_TO = var.mail_operator_to
    STRIPE_PRICE_ID  = var.stripe_price_id
    # 3・6・12か月のプラン（設計判断 131）。空のプランは申し込みの画面に出さない
    STRIPE_PRICE_ID_3_MONTHS  = var.stripe_price_id_3_months
    STRIPE_PRICE_ID_6_MONTHS  = var.stripe_price_id_6_months
    STRIPE_PRICE_ID_12_MONTHS = var.stripe_price_id_12_months
    # アプリで開くリンクの確認用（/.well-known/assetlinks.json など。設計判断 99）。空の間は 404
    ANDROID_APP_PACKAGE     = var.android_app_package
    ANDROID_APP_CERT_SHA256 = var.android_app_cert_sha256
    APPLE_APP_ID            = var.apple_app_id
    # Google Play の課金（設計判断 106）。パッケージ名はアプリで開くリンクと同じ。使わない間は商品の ID を空にする
    GOOGLE_PLAY_PACKAGE_NAME = var.android_app_package
    GOOGLE_PLAY_PRODUCT_ID   = var.google_play_enabled ? var.google_play_product_id : ""
    # アプリのプッシュ通知（設計判断 102・178）。メッセージを送った直後に、お相手の端末へすぐ知らせる
    PUSH_ENABLED = tostring(var.push_enabled)
    # 本番の目印。メールの設定を忘れたとき、宛先と本文をログに出さずに送れなかった扱いにする（設計判断 84）
    APP_ENV = "production"
    # 企業サイトのホスト名（設計判断 181。corporate.tf）。このホスト名で開いたときだけ、画面が企業サイトを出す。空なら出さない
    CORPORATE_HOST = var.corporate_domain
  }
  web_secrets = concat(
    ["SUPABASE_SECRET_KEY", "WORKER_SHARED_SECRET", "MAIL_SMTP_URL", "STRIPE_SECRET_KEY", "STRIPE_WEBHOOK_SECRET", "ACCOUNT_SIGNAL_SECRET"],
    var.expo_access_token_enabled ? ["EXPO_ACCESS_TOKEN"] : [],
    var.web_push_enabled ? ["VAPID_PRIVATE_KEY"] : [],
    var.google_play_enabled ? ["GOOGLE_PLAY_SERVICE_ACCOUNT_JSON"] : [],
  )

  worker_environment = {
    PORT                = "8080"
    SUPABASE_URL        = var.supabase_url
    CONVERSATION_ENGINE = "simple"
    PERSONA_GENERATOR   = "claude"
    JUDGE_PROMPT        = var.judge_prompt
    AGENT_PROMPT        = var.agent_prompt
    AI_CHAT_PROMPT      = var.ai_chat_prompt
    MAIL_TRANSPORT      = "smtp"
    MAIL_FROM           = local.mail_from
    MAIL_OPERATOR_TO    = var.mail_operator_to
    SITE_URL            = local.site_url
    BATCH_CONCURRENCY   = tostring(var.batch_concurrency)
    BATCH_CRON          = var.batch_cron
    SENTRY_DSN          = var.worker_sentry_dsn
    SENTRY_ENVIRONMENT  = var.environment
    # アプリのプッシュ通知（設計判断 102）。日次バッチと10分ごとのメッセージの通知が Expo へ送る
    PUSH_ENABLED = tostring(var.push_enabled)
    # Google Play の課金の同期（設計判断 106）。使わない間はパッケージ名を空にする（同期は何もしない）
    GOOGLE_PLAY_PACKAGE_NAME        = var.google_play_enabled ? var.android_app_package : ""
    GOOGLE_PLAY_PUBSUB_SUBSCRIPTION = var.google_play_pubsub_subscription
    # AWS で動かすときは本物の会話エンジンと人物像の作成だけを使う（仮の実装のままなら起動しない）
    APP_ENV = "production"
  }
  # 日次バッチにだけ渡す設定。AI どうしの発言で考える量（設計判断 219）は、ワーカーの常駐のサービスには
  # 渡さない（サンプル会話は画面がワーカーを待つのが60秒までで、考えると1晩にかかる時間が約3倍になる）。
  # 日次バッチのタスク定義を使うほかの定期実行（メッセージの通知など。scheduler.tf）は会話エンジンを使わない
  batch_environment = merge(local.worker_environment, {
    AGENT_THINKING = var.batch_agent_thinking
  })
  worker_secrets = ["SUPABASE_SECRET_KEY", "WORKER_SHARED_SECRET", "ANTHROPIC_API_KEY", "MAIL_SMTP_URL"]
  # 日次バッチは内部API を受けないので、共有シークレットは渡さない
  batch_secrets = concat(
    ["SUPABASE_SECRET_KEY", "ANTHROPIC_API_KEY", "MAIL_SMTP_URL"],
    var.expo_access_token_enabled ? ["EXPO_ACCESS_TOKEN"] : [],
    var.web_push_enabled ? ["VAPID_PRIVATE_KEY"] : [],
    var.google_play_enabled ? ["GOOGLE_PLAY_SERVICE_ACCOUNT_JSON"] : [],
  )

  # コンテナの根のファイルシステムを読み取り専用にする（設計判断 149）。入り込まれても、プログラムを書き換えたり
  # 道具を置いたりしにくくする。書けるのは /tmp だけで、タスクの一時的な保存領域（Fargate の既定で 20 GiB。
  # タスクが終わると消える）を付ける。持ち主はイメージの VOLUME（/tmp）で決めている（apps/*/Dockerfile）。
  # ECS Exec は根に書けないと動かないので、enable_ecs_exec を true にした間だけ書けるようにする
  readonly_root_filesystem = !var.enable_ecs_exec
  tmp_mount_points         = [{ sourceVolume = "tmp", containerPath = "/tmp", readOnly = false }]
}

resource "aws_ecs_task_definition" "web" {
  family                   = "${local.name}-web"
  requires_compatibilities = ["FARGATE"]
  network_mode             = "awsvpc"
  cpu                      = var.web_cpu
  memory                   = var.web_memory
  execution_role_arn       = aws_iam_role.execution["web"].arn
  task_role_arn            = local.task_role_arn

  runtime_platform {
    operating_system_family = "LINUX"
    cpu_architecture        = "X86_64"
  }

  # /tmp に付ける一時的な保存領域（上の readonly_root_filesystem）
  volume {
    name = "tmp"
  }

  container_definitions = jsonencode([{
    name      = "web"
    image     = local.image["web"]
    essential = true
    portMappings = [{
      name          = "http"
      containerPort = 3000
      protocol      = "tcp"
      appProtocol   = "http"
    }]
    readonlyRootFilesystem = local.readonly_root_filesystem
    mountPoints            = local.tmp_mount_points
    environment            = [for key, value in local.web_environment : { name = key, value = value }]
    secrets                = [for key in local.web_secrets : { name = key, valueFrom = local.task_secret_refs.web[key] }]
    logConfiguration = {
      logDriver = "awslogs"
      options = {
        awslogs-group         = aws_cloudwatch_log_group.app["web"].name
        awslogs-region        = var.region
        awslogs-stream-prefix = "web"
      }
    }
    stopTimeout = 30
  }])
}

resource "aws_ecs_task_definition" "worker" {
  family                   = "${local.name}-worker"
  requires_compatibilities = ["FARGATE"]
  network_mode             = "awsvpc"
  cpu                      = var.worker_cpu
  memory                   = var.worker_memory
  execution_role_arn       = aws_iam_role.execution["worker"].arn
  task_role_arn            = local.task_role_arn

  runtime_platform {
    operating_system_family = "LINUX"
    cpu_architecture        = "X86_64"
  }

  volume {
    name = "tmp"
  }

  container_definitions = jsonencode([{
    name      = "worker"
    image     = local.image["worker"]
    essential = true
    portMappings = [{
      name          = "worker"
      containerPort = 8080
      protocol      = "tcp"
      appProtocol   = "http"
    }]
    readonlyRootFilesystem = local.readonly_root_filesystem
    mountPoints            = local.tmp_mount_points
    environment            = [for key, value in local.worker_environment : { name = key, value = value }]
    secrets                = [for key in local.worker_secrets : { name = key, valueFrom = local.task_secret_refs.worker[key] }]
    # イメージに curl がないので、Python で /healthz を呼ぶ
    healthCheck = {
      command     = ["CMD", "python", "-c", "import urllib.request; urllib.request.urlopen('http://127.0.0.1:8080/healthz', timeout=3)"]
      interval    = 30
      timeout     = 5
      retries     = 3
      startPeriod = 20
    }
    logConfiguration = {
      logDriver = "awslogs"
      options = {
        awslogs-group         = aws_cloudwatch_log_group.app["worker"].name
        awslogs-region        = var.region
        awslogs-stream-prefix = "worker"
      }
    }
    stopTimeout = 30
  }])
}

resource "aws_ecs_task_definition" "batch" {
  family                   = local.task_family.batch
  requires_compatibilities = ["FARGATE"]
  network_mode             = "awsvpc"
  cpu                      = var.batch_cpu
  memory                   = var.batch_memory
  execution_role_arn       = aws_iam_role.execution["worker"].arn
  task_role_arn            = local.task_role_arn

  runtime_platform {
    operating_system_family = "LINUX"
    cpu_architecture        = "X86_64"
  }

  volume {
    name = "tmp"
  }

  container_definitions = jsonencode([{
    name                   = "batch"
    image                  = local.image["worker"]
    essential              = true
    command                = ["python", "-m", "sakini_worker.batch"]
    readonlyRootFilesystem = local.readonly_root_filesystem
    mountPoints            = local.tmp_mount_points
    environment            = [for key, value in local.batch_environment : { name = key, value = value }]
    secrets                = [for key in local.batch_secrets : { name = key, valueFrom = local.task_secret_refs.worker[key] }]
    logConfiguration = {
      logDriver = "awslogs"
      options = {
        awslogs-group         = aws_cloudwatch_log_group.app["batch"].name
        awslogs-region        = var.region
        awslogs-stream-prefix = "batch"
      }
    }
  }])
}

locals {
  service_connect_logs = {
    awslogs-group         = aws_cloudwatch_log_group.app["service-connect"].name
    awslogs-region        = var.region
    awslogs-stream-prefix = "service-connect"
  }
}

resource "aws_ecs_service" "worker" {
  name                               = local.service_name.worker
  cluster                            = aws_ecs_cluster.main.id
  task_definition                    = aws_ecs_task_definition.worker.arn
  desired_count                      = var.worker_desired_count
  launch_type                        = "FARGATE"
  enable_execute_command             = var.enable_ecs_exec
  propagate_tags                     = "SERVICE"
  deployment_minimum_healthy_percent = 100
  deployment_maximum_percent         = 200

  deployment_circuit_breaker {
    enable   = true
    rollback = true
  }

  network_configuration {
    subnets          = aws_subnet.private[*].id
    security_groups  = [aws_security_group.worker.id]
    assign_public_ip = false
  }

  service_connect_configuration {
    enabled   = true
    namespace = aws_service_discovery_http_namespace.main.arn

    service {
      port_name      = "worker"
      discovery_name = "worker"
      client_alias {
        port     = 8080
        dns_name = "worker"
      }
      # 1回の要求を待つ時間。指定しないと15秒で切れ、サンプル会話（20〜33秒）が毎回失敗する（設計判断 165）
      timeout {
        per_request_timeout_seconds = var.worker_request_timeout_seconds
      }
    }

    log_configuration {
      log_driver = "awslogs"
      options    = local.service_connect_logs
    }
  }
}

resource "aws_ecs_service" "web" {
  name                               = local.service_name.web
  cluster                            = aws_ecs_cluster.main.id
  task_definition                    = aws_ecs_task_definition.web.arn
  desired_count                      = var.web_min_count
  launch_type                        = "FARGATE"
  enable_execute_command             = var.enable_ecs_exec
  propagate_tags                     = "SERVICE"
  health_check_grace_period_seconds  = 60
  deployment_minimum_healthy_percent = 100
  deployment_maximum_percent         = 200

  deployment_circuit_breaker {
    enable   = true
    rollback = true
  }

  network_configuration {
    subnets          = aws_subnet.private[*].id
    security_groups  = [aws_security_group.web.id]
    assign_public_ip = false
  }

  load_balancer {
    target_group_arn = aws_lb_target_group.web.arn
    container_name   = "web"
    container_port   = 3000
  }

  # 画面はワーカーを呼ぶだけ（自分は名前を出さない）
  service_connect_configuration {
    enabled   = true
    namespace = aws_service_discovery_http_namespace.main.arn

    log_configuration {
      log_driver = "awslogs"
      options    = local.service_connect_logs
    }
  }

  # 数は下の自動の増減に任せる
  lifecycle {
    ignore_changes = [desired_count]
  }

  depends_on = [aws_lb_listener.https, aws_ecs_service.worker]
}

resource "aws_appautoscaling_target" "web" {
  service_namespace  = "ecs"
  resource_id        = "service/${aws_ecs_cluster.main.name}/${aws_ecs_service.web.name}"
  scalable_dimension = "ecs:service:DesiredCount"
  min_capacity       = var.web_min_count
  max_capacity       = var.web_max_count
}

resource "aws_appautoscaling_policy" "web_cpu" {
  name               = "${local.name}-web-cpu"
  policy_type        = "TargetTrackingScaling"
  service_namespace  = aws_appautoscaling_target.web.service_namespace
  resource_id        = aws_appautoscaling_target.web.resource_id
  scalable_dimension = aws_appautoscaling_target.web.scalable_dimension

  target_tracking_scaling_policy_configuration {
    target_value = 60
    predefined_metric_specification {
      predefined_metric_type = "ECSServiceAverageCPUUtilization"
    }
  }
}
