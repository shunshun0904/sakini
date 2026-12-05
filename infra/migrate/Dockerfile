# syntax=docker/dockerfile:1
# 本番の DB にマイグレーションを当てるコンテナ（設計判断 199）。AWS の ECS（Fargate）で、デプロイのたびに、
# 画面とワーカーを入れ替える前に1回だけ動かす（.github/workflows/deploy-aws.yml・infra/terraform/app/migrate.tf）。
# リポジトリの根で作る。送るファイルは、同じ場所の Dockerfile.dockerignore で、Supabase CLI の版を決めるファイルと、
# 当てるもの（supabase/ の設定・マイグレーション・設定が読むメールのひな形）だけに絞る：
#   docker build -f infra/migrate/Dockerfile -t sakini-migrate .
# DB の接続先（パスワード入り）はイメージに入れない。動かすときに ECS が Secrets Manager から DATABASE_URL で渡す

# Supabase CLI は、手元と CI と同じ版（package.json と pnpm-lock.yaml）を入れる。
# CLI は、OS と CPU に合うバイナリを別のパッケージ（@supabase/cli-linux-x64 など）で持つので、それだけを写す
FROM node:22-slim AS cli
# pnpm の版は package.json の packageManager と CI（.github/workflows/ci.yml）にそろえる
ARG PNPM_VERSION=10.28.0
RUN npm install -g pnpm@${PNPM_VERSION}
WORKDIR /repo
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN pnpm install --frozen-lockfile --filter sakini --ignore-scripts \
    && bin=$(node -e ' \
      const path = require("node:path"); \
      const launcher = require("node:module").createRequire(require.resolve("supabase/package.json")); \
      const pkg = launcher.resolve(`@supabase/cli-linux-${process.arch}/package.json`); \
      console.log(path.join(path.dirname(pkg), "bin", "supabase"));') \
    && install -m 0755 "$bin" /usr/local/bin/supabase \
    && /usr/local/bin/supabase --version

FROM debian:bookworm-slim
COPY --from=cli /usr/local/bin/supabase /usr/local/bin/supabase
COPY --chmod=0755 infra/migrate/migrate.sh /usr/local/bin/migrate
WORKDIR /app
COPY supabase/config.toml ./supabase/config.toml
COPY supabase/templates ./supabase/templates
COPY supabase/migrations ./supabase/migrations

# どのコミットのマイグレーションかをログに出す（デプロイのワークフローが入れる）
ARG DEPLOYMENT_VERSION=
# DB へは必ず暗号化してつなぐ（CLI の既定は、TLS がだめなら暗号化なしに落とす。本番の DB は SSL を必須にしている。
# 設計判断 108）。CLI の利用状況の送信と、新しい版の知らせは止める（本番の DB にだけつなぐ）
ENV DEPLOYMENT_VERSION=$DEPLOYMENT_VERSION \
    PGSSLMODE=require \
    SUPABASE_TELEMETRY_DISABLED=1 \
    DO_NOT_TRACK=1 \
    SUPABASE_NO_UPDATE_NOTIFIER=1 \
    SUPABASE_NO_KEYRING=1

# 根のファイルシステムは読み取り専用で動かし、書けるのは /tmp だけにする（設計判断 149）。
# ECS（Fargate）が /tmp に付ける一時的な保存領域は既定で root の 0755 なので、持ち主を migrate にする
RUN useradd --uid 10001 --no-create-home --home-dir /nonexistent --shell /usr/sbin/nologin migrate \
    && chown migrate:migrate /tmp && chmod 1777 /tmp
USER migrate
VOLUME ["/tmp"]

ENTRYPOINT ["/usr/local/bin/migrate"]
