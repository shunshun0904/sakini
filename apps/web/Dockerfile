# syntax=docker/dockerfile:1
# 画面（Next.js）のコンテナ。AWS の ECS（Fargate）で動かす（docs/deployment.md）。
# 共有パッケージ（packages/*）を使うので、リポジトリの根で作る：
#   docker build -f apps/web/Dockerfile --build-arg NEXT_PUBLIC_SUPABASE_URL=... -t sakini-web .
# NEXT_PUBLIC_ で始まる値は、ビルドのときに画面のコードへ埋め込まれる（公開してよい値だけを渡す）。
# 秘密の値（Supabase の secret キーなど）は入れない。動かすときに ECS が Secrets Manager から渡す。

FROM node:22-slim AS base
# pnpm の版は package.json の packageManager と CI（.github/workflows/ci.yml）にそろえる
ARG PNPM_VERSION=10.28.0
ENV NEXT_TELEMETRY_DISABLED=1
RUN npm install -g pnpm@${PNPM_VERSION}

FROM base AS build
WORKDIR /repo
COPY . .
RUN pnpm install --frozen-lockfile --filter "@sakini/web..."
ARG NEXT_PUBLIC_SUPABASE_URL
ARG NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY
ARG NEXT_PUBLIC_SITE_URL
ARG NEXT_PUBLIC_AUTH_GOOGLE_ENABLED=false
ARG NEXT_PUBLIC_AUTH_LINE_ENABLED=false
ARG NEXT_PUBLIC_AUTH_X_ENABLED=false
ARG NEXT_PUBLIC_AUTH_FACEBOOK_ENABLED=false
ARG NEXT_PUBLIC_AUTH_APPLE_ENABLED=false
ARG NEXT_PUBLIC_TURNSTILE_SITE_KEY=
ARG NEXT_PUBLIC_SENTRY_DSN=
ARG NEXT_PUBLIC_SENTRY_ENVIRONMENT=production
ARG NEXT_PUBLIC_SITE_INDEXING=
ARG NEXT_PUBLIC_GA_MEASUREMENT_ID=
ARG NEXT_PUBLIC_GOOGLE_PLAY_PACKAGE=
ARG NEXT_PUBLIC_APP_ANALYTICS_ENABLED=
ARG DEPLOYMENT_VERSION=
ENV NEXT_OUTPUT=standalone \
    NEXT_PUBLIC_SUPABASE_URL=$NEXT_PUBLIC_SUPABASE_URL \
    NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=$NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY \
    NEXT_PUBLIC_SITE_URL=$NEXT_PUBLIC_SITE_URL \
    NEXT_PUBLIC_AUTH_GOOGLE_ENABLED=$NEXT_PUBLIC_AUTH_GOOGLE_ENABLED \
    NEXT_PUBLIC_AUTH_LINE_ENABLED=$NEXT_PUBLIC_AUTH_LINE_ENABLED \
    NEXT_PUBLIC_AUTH_X_ENABLED=$NEXT_PUBLIC_AUTH_X_ENABLED \
    NEXT_PUBLIC_AUTH_FACEBOOK_ENABLED=$NEXT_PUBLIC_AUTH_FACEBOOK_ENABLED \
    NEXT_PUBLIC_AUTH_APPLE_ENABLED=$NEXT_PUBLIC_AUTH_APPLE_ENABLED \
    NEXT_PUBLIC_TURNSTILE_SITE_KEY=$NEXT_PUBLIC_TURNSTILE_SITE_KEY \
    NEXT_PUBLIC_SENTRY_DSN=$NEXT_PUBLIC_SENTRY_DSN \
    NEXT_PUBLIC_SENTRY_ENVIRONMENT=$NEXT_PUBLIC_SENTRY_ENVIRONMENT \
    NEXT_PUBLIC_SITE_INDEXING=$NEXT_PUBLIC_SITE_INDEXING \
    NEXT_PUBLIC_GA_MEASUREMENT_ID=$NEXT_PUBLIC_GA_MEASUREMENT_ID \
    NEXT_PUBLIC_GOOGLE_PLAY_PACKAGE=$NEXT_PUBLIC_GOOGLE_PLAY_PACKAGE \
    NEXT_PUBLIC_APP_ANALYTICS_ENABLED=$NEXT_PUBLIC_APP_ANALYTICS_ENABLED \
    DEPLOYMENT_VERSION=$DEPLOYMENT_VERSION
RUN pnpm --filter @sakini/web build

FROM node:22-slim AS runner
ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    PORT=3000 \
    HOSTNAME=0.0.0.0
WORKDIR /app
# standalone は、モノレポの形のまま（apps/web/server.js と、使う node_modules だけ）を出す
COPY --from=build --chown=node:node /repo/apps/web/.next/standalone ./
COPY --from=build --chown=node:node /repo/apps/web/.next/static ./apps/web/.next/static
COPY --from=build --chown=node:node /repo/apps/web/public ./apps/web/public
# 本番は根のファイルシステムを読み取り専用で動かし、書けるのは /tmp だけにする（設計判断 149）。
# ECS（Fargate）がタスクの一時的な保存領域を /tmp に付ける。付けた領域は既定で root の 0755 で、
# 持ち主は Dockerfile で決められる（VOLUME と同じ場所に付けると、イメージのこの場所の中身が写る）
RUN chown node:node /tmp && chmod 1777 /tmp
# node イメージに入っている、root ではない利用者で動かす
USER node
VOLUME ["/tmp"]
EXPOSE 3000
CMD ["node", "apps/web/server.js"]
