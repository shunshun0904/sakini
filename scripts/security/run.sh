#!/usr/bin/env bash
# 手元でできる脆弱性診断をまとめて流す（設計判断 115。流し方と結果の読み方は docs/security-self-check.md）。
# 本番には触れない：権限の確かめと ZAP は、手元の Web（http://127.0.0.1:3000）と手元の Supabase だけを相手にする。
#
#   scripts/security/run.sh               # secrets iac mobile access zap を流す
#   scripts/security/run.sh access zap    # 選んだものだけを流す
#   scripts/security/run.sh zap-full      # ZAP で攻撃も試す（時間がかかる。手元の Web だけに向ける）
#
#   secrets  ：Git の履歴に秘密の値が入っていないか（gitleaks。Docker）
#   iac      ：Terraform の設定（checkov。uv）
#   mobile   ：アプリのバンドル（iOS・Android）に秘密の値が入っていないか
#   access   ：利用者どうしの権限（probe-access.mjs。手元の Supabase と Web）
#   zap      ：画面の外からの検査。見るだけ（ZAP の baseline。Docker と手元の Web）
#   zap-full ：画面の外からの検査。攻撃も試す（ZAP の full scan）
#
# 結果は reports/security/<日時>/ に置く（コミットしない）。
# 理由があって受け入れた指摘は checkov-accepted.txt と zap-accepted.txt に書く
set -uo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
HERE="$ROOT/scripts/security"
OUT="$ROOT/reports/security/$(date +%Y%m%d-%H%M%S)"
WEB_URL="http://127.0.0.1:3000"
# CI（.github/workflows/ci.yml の secrets）と同じ版。中身の要約（digest）で固定する
GITLEAKS_IMAGE="zricethezav/gitleaks:v8.30.1@sha256:c00b6bd0aeb3071cbcb79009cb16a60dd9e0a7c60e2be9ab65d25e6bc8abbb7f"
ZAP_IMAGE="zaproxy/zap-stable:2.17.0"
CHECKOV_VERSION="3.4.11"

if [ $# -eq 0 ]; then
  set -- secrets iac mobile access zap
fi
mkdir -p "$OUT"

web_is_up() {
  if ! curl -sf -o /dev/null "$WEB_URL/api/health/live"; then
    echo "手元の Web が動いていません：pnpm --filter @sakini/web build && pnpm --filter @sakini/web start"
    return 1
  fi
}

supabase_is_local() {
  if ! grep -qE '^NEXT_PUBLIC_SUPABASE_URL="?http://(127\.0\.0\.1|localhost)[:/]' "$ROOT/apps/web/.env.local" 2>/dev/null; then
    echo "apps/web/.env.local の Supabase がローカルではありません（pnpm db:start と pnpm setup:env）"
    return 1
  fi
}

step_secrets() {
  if [ "$(git -C "$ROOT" rev-parse --is-shallow-repository)" = "true" ]; then
    echo "（注意）浅いクローンなので、履歴の一部だけを調べます（全部は git fetch --unshallow のあと）"
  fi
  # コンテナは root で動くので、リポジトリの持ち主が違っても読めるよう safe.directory を渡す（CI と同じ）
  docker run --rm -v "$ROOT":/repo:ro -v "$OUT":/out \
    -e GIT_CONFIG_COUNT=1 -e GIT_CONFIG_KEY_0=safe.directory -e GIT_CONFIG_VALUE_0=/repo \
    "$GITLEAKS_IMAGE" git /repo --config /repo/.gitleaks.toml --no-banner --redact \
    --report-format json --report-path /out/secrets.json > "$OUT/secrets.log" 2>&1
  local code=$?
  tail -n 2 "$OUT/secrets.log"
  return $code
}

step_iac() {
  # --skip-download：checkov の会社（Prisma Cloud）から説明などを取りに行かない
  uvx --quiet "checkov@$CHECKOV_VERSION" -d "$ROOT/infra/terraform" --framework terraform \
    --compact --quiet --skip-download -o json --soft-fail > "$OUT/checkov.json" 2> "$OUT/checkov.log" || return 2
  node "$HERE/summary.mjs" checkov "$OUT/checkov.json"
}

step_mobile() {
  # Hermes の形（.hbc）は文字を区切りなしに詰めるので、ライブラリの "sb_secret_"（鍵の形を見分ける文字）が
  # 次の文字とつながって鍵に見える。中身は同じ JavaScript のまま書き出して調べる（--no-bytecode）
  local bundle="$OUT/mobile-bundle"
  (cd "$ROOT" && pnpm --filter @sakini/mobile exec expo export --platform ios --platform android \
    --no-bytecode --output-dir "$bundle") > "$OUT/mobile-export.log" 2>&1 || {
    echo "アプリのバンドルを作れませんでした（$OUT/mobile-export.log）"
    return 2
  }
  # サーバーだけが持つ鍵の形と、その環境変数の名前（入っていたら、サーバーのコードがアプリに混ざっている）
  local patterns=(
    'sb_secret_[A-Za-z0-9_-]{10,}' 'service_role' 'sk_(live|test)_[A-Za-z0-9]{10,}'
    'rk_(live|test)_[A-Za-z0-9]{10,}' 'whsec_[A-Za-z0-9]{10,}' 'sk-ant-[A-Za-z0-9_-]{10,}'
    'AKIA[0-9A-Z]{16}' '-----BEGIN [A-Z ]*PRIVATE KEY-----' '"private_key":"'
    'SUPABASE_SECRET_KEY|ANTHROPIC_API_KEY|STRIPE_SECRET_KEY|STRIPE_WEBHOOK_SECRET|ACCOUNT_SIGNAL_SECRET'
    'GOOGLE_PLAY_SERVICE_ACCOUNT_JSON|TURNSTILE_SECRET_KEY|EXPO_ACCESS_TOKEN|VAPID_PRIVATE_KEY|SENTRY_AUTH_TOKEN|DATABASE_URL'
  )
  local found=0 pattern count
  for pattern in "${patterns[@]}"; do
    count=$(grep -raoE -- "$pattern" "$bundle" | wc -l | tr -d ' ')
    if [ "$count" != "0" ]; then
      echo "NG $pattern：$count か所"
      found=1
    fi
  done
  echo "アプリのバンドル：$(find "$bundle" -type f | wc -l | tr -d ' ') 個のファイルを調べました"
  return $found
}

step_access() {
  supabase_is_local && web_is_up || return 2
  node "$HERE/probe-access.mjs" "$OUT/access.json" > "$OUT/access.log" 2>&1
  local code=$?
  grep -E '^NG|件のうち|途中で止まりました' "$OUT/access.log"
  return $code
}

step_zap() {
  local script="$1" name="$2"
  supabase_is_local && web_is_up || return 2
  # Linux はホストのネットワークで 127.0.0.1 の Web を見る。Docker Desktop（Mac・Windows）は host.docker.internal
  local network=(--network host) target="$WEB_URL"
  if [ "$(uname -s)" != "Linux" ]; then
    network=()
    target="http://host.docker.internal:3000"
  fi
  mkdir -p "$OUT/zap" && chmod 777 "$OUT/zap"
  # 空の配列は、古い bash（Mac の 3.2）だと set -u で止まるので、要素があるときだけ展開する
  docker run --rm ${network[@]+"${network[@]}"} -v "$OUT/zap":/zap/wrk:rw "$ZAP_IMAGE" "$script" -t "$target" -m 3 -I \
    -J "$name.json" -r "$name.html" > "$OUT/zap/$name.log" 2>&1
  if [ ! -f "$OUT/zap/$name.json" ]; then
    echo "ZAP の結果がありません（$OUT/zap/$name.log）"
    return 2
  fi
  node "$HERE/summary.mjs" zap "$OUT/zap/$name.json"
}

overall=0
summary=()
for step in "$@"; do
  echo "== $step"
  case "$step" in
    secrets) step_secrets ;;
    iac) step_iac ;;
    mobile) step_mobile ;;
    access) step_access ;;
    zap) step_zap zap-baseline.py zap-baseline ;;
    zap-full) step_zap zap-full-scan.py zap-full ;;
    *)
      echo "知らない名前です：$step（secrets iac mobile access zap zap-full）"
      exit 2
      ;;
  esac
  case $? in
    0) summary+=("$step：問題なし") ;;
    1) summary+=("$step：要確認（上の NG を見る）") && overall=1 ;;
    *) summary+=("$step：流せなかった") && overall=1 ;;
  esac
done

echo
echo "== まとめ（${OUT#"$ROOT"/}）"
printf '%s\n' "${summary[@]}"
exit $overall
