#!/usr/bin/env bash
# ローカルの Supabase（supabase start 済み）の値から、Web・ワーカー・アプリの .env を作る。
#   使い方: scripts/setup-env.sh
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

status="$(npx supabase status -o env 2>/dev/null)"
get() { grep -E "^$1=" <<<"$status" | head -1 | cut -d= -f2- | sed -e 's/^"//' -e 's/"$//'; }

API_URL="$(get API_URL)"
PUBLISHABLE_KEY="$(get PUBLISHABLE_KEY)"
SECRET_KEY="$(get SECRET_KEY)"
if [[ -z "$API_URL" || -z "$PUBLISHABLE_KEY" || -z "$SECRET_KEY" ]]; then
  echo "Supabase の値が取れませんでした。先に pnpm db:start を実行してください。" >&2
  exit 1
fi

SHARED_SECRET="$(openssl rand -hex 24)"

if [[ -f apps/web/.env.local && "${FORCE:-}" != "1" ]]; then
  echo "apps/web/.env.local は既にあります（上書きするには FORCE=1）"
else
  cat > apps/web/.env.local <<ENV
NEXT_PUBLIC_SUPABASE_URL=$API_URL
NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=$PUBLISHABLE_KEY
NEXT_PUBLIC_SITE_URL=http://localhost:3000
NEXT_PUBLIC_AUTH_GOOGLE_ENABLED=false
# ローカルの LINE は、E2E（e2e/line-login.spec.ts）が作る偽の LINE だけ（設計判断 212）
NEXT_PUBLIC_AUTH_LINE_ENABLED=true
# ローカルの X は、E2E（e2e/x-login.spec.ts）が作る偽の X だけ（設計判断 213）
NEXT_PUBLIC_AUTH_X_ENABLED=true
# ローカルの Facebook は、E2E（e2e/facebook-login.spec.ts）が作る偽の Facebook だけ（設計判断 214）
NEXT_PUBLIC_AUTH_FACEBOOK_ENABLED=true
# Apple は出さない。Supabase の apple は行き先を差し替えられず（偽の Apple につなげない）、本物の Apple には
# Apple Developer Program の設定が要る（設計判断 215）
NEXT_PUBLIC_AUTH_APPLE_ENABLED=false
SUPABASE_SECRET_KEY=$SECRET_KEY
WORKER_URL=http://127.0.0.1:8000
WORKER_SHARED_SECRET=$SHARED_SECRET
MAIL_TRANSPORT=smtp
MAIL_SMTP_URL=smtp://127.0.0.1:54325
MAIL_FROM=Sakini <no-reply@sakini.local>
MAIL_OPERATOR_TO=ops@sakini.local
ENV
  echo "apps/web/.env.local を作成しました"
fi

if [[ -f apps/worker/.env && "${FORCE:-}" != "1" ]]; then
  echo "apps/worker/.env は既にあります（上書きするには FORCE=1）"
else
  web_secret="$(grep -E '^WORKER_SHARED_SECRET=' apps/web/.env.local | cut -d= -f2-)"
  cat > apps/worker/.env <<ENV
SUPABASE_URL=$API_URL
SUPABASE_SECRET_KEY=$SECRET_KEY
WORKER_SHARED_SECRET=$web_secret
# Claude を使うときは simple / claude にし、ANTHROPIC_API_KEY を入れる
CONVERSATION_ENGINE=mock
PERSONA_GENERATOR=template
ANTHROPIC_API_KEY=
MAIL_TRANSPORT=smtp
MAIL_SMTP_URL=smtp://127.0.0.1:54325
MAIL_FROM=Sakini <no-reply@sakini.local>
MAIL_OPERATOR_TO=ops@sakini.local
SITE_URL=http://localhost:3000
ENV
  echo "apps/worker/.env を作成しました"
fi

if [[ -f apps/mobile/.env && "${FORCE:-}" != "1" ]]; then
  echo "apps/mobile/.env は既にあります（上書きするには FORCE=1）"
else
  # 実機（Expo Go）から使うときは、127.0.0.1 と localhost を PC の LAN の IP アドレスに書き換える
  cat > apps/mobile/.env <<ENV
EXPO_PUBLIC_SUPABASE_URL=$API_URL
EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY=$PUBLISHABLE_KEY
EXPO_PUBLIC_WEB_URL=http://localhost:3000
ENV
  echo "apps/mobile/.env を作成しました（実機から使うときは、IP アドレスに書き換える）"
fi
