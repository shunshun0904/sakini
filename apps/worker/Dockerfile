# ワーカーのコンテナ。AWS の ECS で、内部API（サービス）と日次バッチ（タスク）に同じイメージを使う。
#   内部API：既定の CMD
#   日次バッチ：コマンドを `python -m sakini_worker.batch` に上書きして実行
FROM python:3.13-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    UV_COMPILE_BYTECODE=1 \
    UV_LINK_MODE=copy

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
