"""AIとの会話（設計判断 190）：話す人の質問に、持ち主の AI の返事を作って残す。

画面のサーバーが、本人のトークンで begin_ai_chat_turn（回数と話せるかを DB が確かめ、質問を残す）を
呼んだあと、内部API POST /internal/ai-chats/reply でここを呼ぶ。

1. ai_chat_context で、質問と、持ち主の人物像・プロフィール・AI どうしの会話・これまでの往復を読む
2. 今は話せない（運営が止めた・持ち主が受け付けない設定にした・ブロック・提案の期限切れなど）なら、
   質問を消す
3. 質問に連絡先や URL があれば、Claude に送らずに質問を消す（画面は「連絡先やURLは送れません」）
4. 返事を作る。作れなかったら質問を消す（使ったトークンは1日の上限に数える）
5. 返事に連絡先などが混じっていたら、決まった返事に差し替えて残す（answer_ai_chat_turn。
   話す人の質問に見つかった出るべきでない内容も一緒に残し、運営への通知と、持ち主に見せないことは
   DB が決める）。返事を作った部品の名前と版（`claude`・`0.1.0+aichat-v3` など。設計判断 196）も残す

消した質問は、1日の回数に数えない（DB が質問の行で数えるため）。
"""

from __future__ import annotations

import logging
from dataclasses import asdict
from datetime import date
from typing import Any, Protocol

import httpx

from sakini_worker.engine.base import Turn
from sakini_worker.engine.chat import (
    AiChatContext,
    AiChatError,
    AiChatResponder,
    ChatExchange,
)
from sakini_worker.safety import find_contact_info, find_unsafe_content_in_messages
from sakini_worker.services import age_on, persona_input

logger = logging.getLogger(__name__)

# 返事の長さの上限（DB の ai_chat_turns.answer と同じ）
ANSWER_MAX = 1000
# 返事に連絡先や AI への指示のような表現が混じっていたときに、代わりに残す返事
FALLBACK_ANSWER = "ごめんなさい、そのことにはお答えできません。ほかに聞いてみたいことはありますか？"


class AiChatStoreError(RuntimeError):
    pass


class TurnNotFoundError(Exception):
    """質問が見つからない（取り消された・退会などで消えた）。"""


class TurnAnsweredError(Exception):
    """質問にもう返事がある・返事を残す前に質問が消えた。"""


class ChatUnavailableError(Exception):
    """今はこの AI と話せない（理由は話す人に伝えない）。"""


class ContactInfoError(Exception):
    """質問に連絡先や URL がある。"""

    def __init__(self, kinds: list[str]) -> None:
        super().__init__(f"question contains contact info: {', '.join(kinds)}")
        self.kinds = kinds


class AiChatStore(Protocol):
    def context(self, turn_id: int) -> dict[str, Any] | None: ...

    def answer(
        self,
        turn_id: int,
        answer: str,
        token_usage: dict[str, Any],
        concerns: list[dict[str, str]],
        *,
        engine_name: str,
        engine_version: str,
    ) -> bool: ...

    def discard(self, turn_id: int, token_usage: dict[str, Any]) -> None: ...


def _check_status(response: httpx.Response, what: str) -> None:
    if response.status_code >= 400:
        raise AiChatStoreError(f"{what} failed: HTTP {response.status_code}")


class SupabaseAiChatStore:
    """DB 関数（service role だけが呼べる）を、ワーカーの secret キーで呼ぶ。"""

    def __init__(
        self,
        url: str,
        secret_key: str,
        timeout: float = 20.0,
        transport: httpx.BaseTransport | None = None,
    ) -> None:
        if not secret_key:
            raise AiChatStoreError("SUPABASE_SECRET_KEY is not set")
        self._client = httpx.Client(
            base_url=url.rstrip("/"),
            headers={"apikey": secret_key},
            timeout=timeout,
            transport=transport,
        )

    def close(self) -> None:
        self._client.close()

    def _rpc(self, fn: str, args: dict[str, Any]) -> httpx.Response:
        return self._client.post(f"/rest/v1/rpc/{fn}", json=args)

    def context(self, turn_id: int) -> dict[str, Any] | None:
        response = self._rpc("ai_chat_context", {"p_turn_id": turn_id})
        # 質問がないとき、DB は P0002 を返す（PostgREST は HTTP 404 にする）
        if response.status_code == 404 or (
            response.status_code >= 400 and '"P0002"' in response.text
        ):
            return None
        _check_status(response, "reading the chat")
        return response.json()

    def answer(
        self,
        turn_id: int,
        answer: str,
        token_usage: dict[str, Any],
        concerns: list[dict[str, str]],
        *,
        engine_name: str,
        engine_version: str,
    ) -> bool:
        response = self._rpc(
            "answer_ai_chat_turn",
            {
                "p_turn_id": turn_id,
                "p_answer": answer,
                "p_token_usage": token_usage,
                "p_concerns": concerns,
                # 返事を作った部品の名前と版（設計判断 196。版の末尾が返事の指示の版）
                "p_engine_name": engine_name,
                "p_engine_version": engine_version,
            },
        )
        _check_status(response, "saving the reply")
        return bool(response.json())

    def discard(self, turn_id: int, token_usage: dict[str, Any]) -> None:
        response = self._rpc(
            "discard_ai_chat_turn", {"p_turn_id": turn_id, "p_token_usage": token_usage}
        )
        _check_status(response, "discarding the question")


def build_context(row: dict[str, Any], today: date | None = None) -> AiChatContext:
    """ai_chat_context の結果を、返事を作る形にする（年齢は今日の時点で数える）。"""
    persona_row = row.get("persona") or {}
    owner = persona_input(
        str(row.get("owner_id") or ""),
        str(row.get("owner_name") or ""),
        persona_row,
        age_on(row.get("owner_birth_date"), today),
        row.get("owner_prefecture"),
    )
    owner_side = "a" if row.get("owner_side") == "a" else "b"
    ai_messages = [
        Turn(turn=int(m["turn"]), speaker=m["speaker"], content=str(m["content"]))
        for m in row.get("ai_messages") or []
        if m.get("speaker") in ("a", "b")
    ]
    history = [
        ChatExchange(question=str(h["question"]), answer=str(h["answer"]))
        for h in row.get("history") or []
        if h.get("question") and h.get("answer")
    ]
    return AiChatContext(
        owner=owner,
        talker_name=str(row.get("talker_name") or ""),
        owner_side=owner_side,
        ai_messages=ai_messages,
        history=history,
    )


def safe_answer(answer: str) -> str:
    """返事に連絡先や AI への指示のような表現があれば、決まった返事に替える。長すぎる返事は切る。"""
    text = answer.strip()
    if kinds := find_unsafe_content_in_messages([text]):
        logger.warning("ai chat reply replaced: %s", ", ".join(kinds))
        return FALLBACK_ANSWER
    return text[:ANSWER_MAX].strip()


def _discard_quietly(store: AiChatStore, turn_id: int, token_usage: dict[str, Any]) -> None:
    """質問を消す。消せなくても元の失敗を返したいので、投げない（残った質問は次の質問のときに
    DB が片付ける）。"""
    try:
        store.discard(turn_id, token_usage)
    except Exception:
        logger.exception("failed to discard an ai chat question")


def reply_to_turn(
    store: AiChatStore, responder: AiChatResponder, turn_id: int, today: date | None = None
) -> dict[str, Any]:
    """質問に返事を作って残し、残した返事を返す。"""
    row = store.context(turn_id)
    if row is None:
        raise TurnNotFoundError("turn not found")
    if row.get("answered"):
        raise TurnAnsweredError("turn already answered")
    if not row.get("available") or not row.get("persona"):
        store.discard(turn_id, {})
        raise ChatUnavailableError("chat is not available")

    question = str(row.get("question") or "")
    if kinds := find_contact_info(question):
        store.discard(turn_id, {})
        raise ContactInfoError(kinds)

    try:
        reply = responder.reply(build_context(row, today), question)
    except AiChatError as error:
        _discard_quietly(store, turn_id, error.token_usage)
        raise
    except BaseException:
        # Claude API が使えないときなど。使ったトークンは分からないので数えない
        _discard_quietly(store, turn_id, {})
        raise

    answer = safe_answer(reply.answer)
    concerns = [asdict(concern) for concern in reply.concerns]
    saved = store.answer(
        turn_id,
        answer,
        reply.token_usage,
        concerns,
        engine_name=responder.name,
        engine_version=responder.version,
    )
    if not saved:
        raise TurnAnsweredError("turn was cancelled or answered before saving")
    return {"answer": answer}
