"""内部API（FastAPI）。公開せず、Next.js のサーバーからのみ共有シークレット付きで呼ぶ。

POST /internal/persona/generate   質問票からペルソナ文を生成して新バージョンとして保存
POST /internal/sessions/preview   会話エンジンをテスト相手で実行（保存しない）
POST /internal/ai-chats/reply     AIとの会話：持ち主の AI の返事を作る（設計判断 190）
GET  /healthz                     稼働確認
"""

import hmac
import logging
from collections.abc import Iterator
from typing import Annotated, Literal

from fastapi import Depends, FastAPI, Header, HTTPException
from pydantic import BaseModel, Field

from sakini_worker import __version__
from sakini_worker.ai_chat import (
    AiChatStore,
    AiChatStoreError,
    ChatUnavailableError,
    ContactInfoError,
    SupabaseAiChatStore,
    TurnAnsweredError,
    TurnNotFoundError,
    reply_to_turn,
)
from sakini_worker.config import Settings, get_settings
from sakini_worker.engine import ConversationEngine, get_engine
from sakini_worker.engine.chat import AiChatError, AiChatResponder
from sakini_worker.engine.registry import get_ai_chat_responder, get_persona_generator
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


class AiChatReplyRequest(BaseModel):
    turn_id: int = Field(ge=1)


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


def get_ai_chat_store(
    settings: Annotated[Settings, Depends(get_settings)],
) -> Iterator[AiChatStore]:
    store = SupabaseAiChatStore(
        settings.supabase_url, settings.supabase_secret_key, settings.request_timeout_seconds
    )
    try:
        yield store
    finally:
        store.close()


def get_ai_chat_responder_dep(
    settings: Annotated[Settings, Depends(get_settings)],
) -> AiChatResponder:
    return get_ai_chat_responder(settings.conversation_engine, settings)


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


@app.post("/internal/ai-chats/reply", dependencies=[Depends(require_internal_secret)])
def ai_chat_reply(
    body: AiChatReplyRequest,
    store: Annotated[AiChatStore, Depends(get_ai_chat_store)],
    responder: Annotated[AiChatResponder, Depends(get_ai_chat_responder_dep)],
) -> dict:
    """AIとの会話（設計判断 190）。画面のサーバーが begin_ai_chat_turn で残した質問に返事を作る。

    返事を作れなかった質問は消す（1日の回数に数えない）。状態は画面のサーバーが文言に替える
    （404 質問がない、409 返事を作れなかった・もう返事がある、412 今は話せない、
    422 連絡先や URL がある）。
    """
    try:
        return reply_to_turn(store, responder, body.turn_id)
    except TurnNotFoundError as error:
        raise HTTPException(status_code=404, detail="turn not found") from error
    except TurnAnsweredError as error:
        raise HTTPException(status_code=409, detail="turn already answered") from error
    except ChatUnavailableError as error:
        raise HTTPException(status_code=412, detail="chat not available") from error
    except ContactInfoError as error:
        raise HTTPException(status_code=422, detail="contact info") from error
    except AiChatError as error:
        logger.warning("ai chat reply discarded: %s", error)
        raise HTTPException(status_code=409, detail="reply discarded") from error
    except AiChatStoreError as error:
        logger.exception("ai chat failed")
        raise HTTPException(status_code=502, detail="database error") from error
    except Exception as error:
        _raise_if_api_unavailable(error, "ai chat")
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
