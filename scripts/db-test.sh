#!/usr/bin/env bash
# pgTAP のテストを psql で直接流す（pg_prove の Docker イメージを使わない版）。
#   使い方: scripts/db-test.sh [DB_URL]
# 既定ではローカルの Supabase（supabase start）に接続する。
set -euo pipefail

DB_URL="${1:-${DB_URL:-postgresql://postgres:postgres@127.0.0.1:54322/postgres}}"
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
failed=0

for file in "$ROOT"/supabase/tests/database/*.test.sql; do
  name="$(basename "$file")"
  output="$(psql "$DB_URL" -X -q -v ON_ERROR_STOP=1 -t -A -f "$file" 2>&1)" || {
    echo "✗ $name（SQLエラー）"
    echo "$output"
    failed=1
    continue
  }
  total="$(grep -cE '^(not )?ok ' <<<"$output" || true)"
  bad="$(grep -E '^not ok ' <<<"$output" || true)"
  if [[ -n "$bad" ]] || grep -q '^# Looks like you failed' <<<"$output"; then
    echo "✗ $name"
    grep -E '^(not ok |#)' <<<"$output"
    failed=1
  else
    echo "✓ $name（${total}件）"
  fi
done

exit "$failed"
