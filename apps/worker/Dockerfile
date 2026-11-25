# ワーカーのコンテナ。AWS の ECS で、内部API（サービス）と日次バッチ（タスク）に同じイメージを使う。
#   内部API：既定の CMD
#   日次バッチ：コマンドを `python -m sakini_worker.batch` に上書きして実行
#   毎晩のバックアップ：`python -m sakini_worker.backup`（infra/terraform/app/backup.tf）
# Debian 13（trixie）の版に固定する（PostgreSQL 17 のクライアントを Debian の標準のパッケージで入れるため）
FROM python:3.13-slim-trixie

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    UV_COMPILE_BYTECODE=1 \
    UV_LINK_MODE=copy

# 毎晩のバックアップが使う pg_dump と psql。Supabase の Postgres（17）と同じ版にする
# （pg_dump は、つなぐ先の DB より古いと動かない。Supabase が上げたら、ここも上げる）
RUN apt-get update \
    && apt-get install -y --no-install-recommends postgresql-client-17 \
    && rm -rf /var/lib/apt/lists/*

COPY --from=ghcr.io/astral-sh/uv:0.11 /uv /usr/local/bin/uv

WORKDIR /app
COPY pyproject.toml uv.lock README.md ./
RUN uv sync --frozen --no-dev --no-install-project
COPY src ./src
RUN uv sync --frozen --no-dev

ENV PATH="/app/.venv/bin:$PATH"
RUN useradd --create-home --uid 10001 worker
USER worker

CMD ["sh", "-c", "uvicorn sakini_worker.api:app --host 0.0.0.0 --port ${PORT:-8080}"]
