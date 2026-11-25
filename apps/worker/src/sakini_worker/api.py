"""内部API（FastAPI）。公開せず、Next.js のサーバーからのみ共有シークレット付きで呼ぶ。

POST /internal/persona/generate   質問票からペルソナ文を生成して新バージョンとして保存
POST /internal/sessions/preview   会話エンジンをテスト相手で実行（保存しない）
GET  /healthz                     稼働確認
"""

import hmac
import logging
from collections.abc import Iterator
from typing import Annotated, Literal

from fastapi import Depends, FastAPI, Header, HTTPException
from pydantic import BaseModel, Field

from sakini_worker import __version__
from sakini_worker.config import Settings, get_settings
from sakini_worker.engine import ConversationEngine, get_engine
from sakini_worker.engine.registry import get_persona_generator
from sakini_worker.llm_errors import is_api_unavailable
from sakini_worker.monitoring import agent_monitoring, today_in_japan
from sakini_worker.observability import configure_logging, init_sentry
from sakini_worker.persona import PersonaGenerator
from sakini_worker.repository import Repository, RepositoryError, SupabaseRepository
from sakini_worker.services import (
    NotFoundError,
    PreconditionError,
    UnsafeConversationError,
    generate_persona,
    preview_session,
)

logger = logging.getLogger("sakini_worker.api")

configure_logging()
init_sentry(get_settings(), "worker-api")

app = FastAPI(
    title="sakini-worker", version=__version__, docs_url=None, redoc_url=None, openapi_url=None
)


class UserRequest(BaseModel):
    user_id: str = Field(pattern=r"^[0-9a-fA-F-]{36}$")


class MonitoringRequest(BaseModel):
    days: Literal[7, 14, 30] = 14


def require_internal_secret(
    settings: Annotated[Settings, Depends(get_settings)],
    x_internal_secret: Annotated[str | None, Header()] = None,
) -> None:
    expected = settings.worker_shared_secret
    if (
        not expected
        or not x_internal_secret
        or not hmac.compare_digest(expected, x_internal_secret)
    ):
        raise HTTPException(status_code=401, detail="unauthorized")


def get_repository(settings: Annotated[Settings, Depends(get_settings)]) -> Iterator[Repository]:
    repo = SupabaseRepository(
        settings.supabase_url, settings.supabase_secret_key, settings.request_timeout_seconds
    )
    try:
        yield repo
    finally:
        repo.close()


def get_conversation_engine(
    settings: Annotated[Settings, Depends(get_settings)],
) -> ConversationEngine:
    return get_engine(settings.conversation_engine, settings)


def get_persona_generator_dep(
    settings: Annotated[Settings, Depends(get_settings)],
) -> PersonaGenerator:
    return get_persona_generator(settings.persona_generator, settings)


@app.get("/healthz")
def healthz(settings: Annotated[Settings, Depends(get_settings)]) -> dict[str, str]:
    return {"status": "ok", "version": __version__, "engine": settings.conversation_engine}


def _raise_if_api_unavailable(error: Exception, what: str) -> None:
    """Claude API が使えないときは 503 で返す（画面は「時間をおいてお試しください」）。

    設計判断 86。"""
    if is_api_unavailable(error):
        logger.warning("%s: Claude API unavailable (%s)", what, type(error).__name__)
        raise HTTPException(status_code=503, detail="ai unavailable") from error


@app.post("/internal/persona/generate", dependencies=[Depends(require_internal_secret)])
def persona_generate(
    body: UserRequest,
    repo: Annotated[Repository, Depends(get_repository)],
    generator: Annotated[PersonaGenerator, Depends(get_persona_generator_dep)],
) -> dict:
    try:
        return {"persona": generate_persona(repo, generator, body.user_id)}
    except NotFoundError as error:
        raise HTTPException(status_code=404, detail=str(error)) from error
    except PreconditionError as error:
        raise HTTPException(status_code=412, detail=str(error)) from error
    except RepositoryError as error:
        logger.exception("persona generation failed")
        raise HTTPException(status_code=502, detail="database error") from error
    except Exception as error:
        _raise_if_api_unavailable(error, "persona generation")
        raise


@app.post("/internal/sessions/preview", dependencies=[Depends(require_internal_secret)])
def sessions_preview(
    body: UserRequest,
    repo: Annotated[Repository, Depends(get_repository)],
    engine: Annotated[ConversationEngine, Depends(get_conversation_engine)],
) -> dict:
    try:
        threshold_setting = repo.get_setting("judgment_score_threshold")
        threshold = float(threshold_setting) if threshold_setting is not None else 0.6
        return preview_session(repo, engine, body.user_id, threshold)
    except NotFoundError as error:
        raise HTTPException(status_code=404, detail=str(error)) from error
    except PreconditionError as error:
        raise HTTPException(status_code=412, detail=str(error)) from error
    except UnsafeConversationError as error:
        logger.warning("preview discarded: %s", error)
        raise HTTPException(status_code=409, detail="conversation discarded") from error
    except RepositoryError as error:
        logger.exception("preview failed")
        raise HTTPException(status_code=502, detail="database error") from error
    except Exception as error:
        _raise_if_api_unavailable(error, "preview")
        raise


@app.post("/internal/monitoring/agents", dependencies=[Depends(require_internal_secret)])
def monitoring_agents(
    body: MonitoringRequest, repo: Annotated[Repository, Depends(get_repository)]
) -> dict:
    """運営の画面（AIの様子）：直近の会話の、AI の話し方・本人らしさ・判定の点数の集計。"""
    try:
        return agent_monitoring(repo, body.days, today_in_japan())
    except RepositoryError as error:
        logger.exception("agent monitoring failed")
        raise HTTPException(status_code=502, detail="database error") from error
