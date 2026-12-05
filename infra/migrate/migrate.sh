#!/bin/sh
# 本番の DB に、まだ当てていないマイグレーションを当てる（設計判断 199）。
# AWS の ECS（Fargate）で、デプロイのたびに、画面とワーカーを入れ替える前に1回だけ動く
# （.github/workflows/deploy-aws.yml・infra/terraform/app/migrate.tf）。
#   - 当てるのは、イメージに入れた supabase/migrations のうち、DB の記録（supabase_migrations.schema_migrations）に
#     ないものだけ。1本ずつトランザクションで当てて記録する。失敗したら、その1本は当てる前に戻って止まる
#     （終了コードが 0 でなければ、ワークフローは画面とワーカーを出さない）
#   - DB の記録にあって、ここにない版がある（古いコミットを出そうとした）ときや、記録の最後より前の日時の版が
#     新しく増えたときは、何も当てずに止まる（Supabase CLI の確かめ。--include-all は付けない）
#   - 根のファイルシステムは読み取り専用で、CLI は設定と一時ファイルを書くので、/tmp に写して動かす
# DB の接続先（パスワード入り）は、ECS が Secrets Manager の database-url から DATABASE_URL で渡す。表示しない
set -eu

if [ -z "${DATABASE_URL:-}" ]; then
  echo "DATABASE_URL がありません（タスク定義の secrets で Secrets Manager の database-url を渡してください）" >&2
  exit 2
fi

work=$(mktemp -d /tmp/migrate.XXXXXX)
cp -R /app/supabase "$work/supabase"
export HOME="$work/home" SUPABASE_HOME="$work/home"
mkdir -p "$HOME"

count=$(find "$work/supabase/migrations" -name '*.sql' | wc -l)
echo "マイグレーションを当てます（コミット ${DEPLOYMENT_VERSION:-不明}。イメージの中のマイグレーション ${count} 本）"
exec supabase db push --remote="$DATABASE_URL" --yes --skip-vault --workdir "$work"
