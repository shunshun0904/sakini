"""AIとの会話（設計判断 190）：提案のお相手（本人）が、持ち主の AI に話しかけ、AI が返事をする。

* 返事は、持ち主の人物像・プロフィール（年齢・居住地）と、提案の前の AI どうしの会話だけから作る。
  書かれていないことは作らず、「本人に聞いてみてください」と答える
* 話す人のメッセージに、会話に出るべきでない内容（勧誘・差別・性的・攻撃的・18歳未満の疑い・
  勧誘の前ぶれ）があれば、返事と同じ呼び出しで書き出してもらう（オーナーの判断。別に判定を
  呼ばないので、費用が増えない）。
  見つかった内容は運営に知らせ、その質問と返事は持ち主に見せない（勧誘の前ぶれは知らせるだけ）
* 連絡先と URL は、Claude に送る前に機械で止める（sakini_worker.ai_chat）
* 本番は Claude（ClaudeAiChatResponder）、開発とテストは LLM を使わない仮の返事
  （MockAiChatResponder）。
  会話エンジンと同じ CONVERSATION_ENGINE（simple / mock）で切り替える
"""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any, Protocol

from pydantic import BaseModel, Field

from sakini_worker.engine.base import Concern, ConcernCategory, PersonaInput, Speaker, Turn
from sakini_worker.engine.claude import DEFAULT_MODEL, ConcernOutputV4, _Usage, concerns_of
from sakini_worker.engine.prompts import AI_CHAT_PROMPT_VERSION, ai_chat_system_prompt


@dataclass(frozen=True)
class ChatExchange:
    """これまでの1往復（話す人の質問と、AI の返事）。"""

    question: str
    answer: str


@dataclass(frozen=True)
class AiChatContext:
    """返事を作るのに使うもの（DB 関数 ai_chat_context から作る）。"""

    owner: (
        PersonaInput  # 持ち主の人物像。hard_constraints に年齢（age）と居住地（prefecture）を入れる
    )
    talker_name: str
    owner_side: Speaker  # AI どうしの会話で、持ち主の AI が話した側
    ai_messages: list[Turn] = field(default_factory=list)
    history: list[ChatExchange] = field(default_factory=list)


@dataclass(frozen=True)
class ChatReply:
    answer: str
    # 話す人のメッセージに見つかった、会話に出るべきでない内容（運営に知らせる）
    concerns: list[Concern]
    token_usage: dict[str, Any]


class AiChatError(RuntimeError):
    """返事を作れなかった（応答の拒否・空の返事・形の違う出力）。使ったトークン数を持つ。"""

    def __init__(self, message: str, token_usage: dict[str, Any] | None = None) -> None:
        super().__init__(message)
        self.token_usage = dict(token_usage or {})


class AiChatResponder(Protocol):
    name: str
    version: str

    def reply(self, context: AiChatContext, question: str) -> ChatReply: ...


class AiChatOutput(BaseModel):
    """返事と、話す人のメッセージの確かめの構造化出力。"""

    answer: str = Field(description="話しかけてきたお相手への返事の本文")
    concerns: list[ConcernOutputV4] = Field(
        description="お相手の最新のメッセージにあった、会話に出るべきでない内容と勧誘の前ぶれ。"
        "なければ空のリスト"
    )


def _ephemeral() -> dict[str, str]:
    return {"type": "ephemeral"}


def chat_messages(history: list[ChatExchange], question: str) -> list[dict[str, Any]]:
    """これまでの往復と今回の質問。話す人の発言は user、AI の返事は assistant。

    最後の質問にキャッシュの区切りを置く（次の往復では、ここまでがキャッシュから読まれる）。"""
    messages: list[dict[str, Any]] = []
    for exchange in history:
        messages.append({"role": "user", "content": exchange.question})
        messages.append({"role": "assistant", "content": exchange.answer})
    messages.append(
        {
            "role": "user",
            "content": [{"type": "text", "text": question, "cache_control": _ephemeral()}],
        }
    )
    return messages


class ClaudeAiChatResponder:
    """Claude で返事を作る。思考なし、指示（system）はキャッシュする。"""

    name = "claude"
    version = f"0.1.0+aichat-{AI_CHAT_PROMPT_VERSION}"

    def __init__(self, client: Any, model: str = DEFAULT_MODEL, max_tokens: int = 1000) -> None:
        self._client = client
        self.model = model
        self.max_tokens = max_tokens

    def reply(self, context: AiChatContext, question: str) -> ChatReply:
        usage = _Usage()
        system = ai_chat_system_prompt(
            context.owner, context.talker_name, context.owner_side, context.ai_messages
        )
        # messages.parse は全体の cache_control を受け取らないので、指示と最後の質問に区切りを置く
        response = self._client.messages.parse(
            model=self.model,
            max_tokens=self.max_tokens,
            system=[{"type": "text", "text": system, "cache_control": _ephemeral()}],
            messages=chat_messages(context.history, question),
            output_format=AiChatOutput,
            thinking={"type": "disabled"},
        )
        usage.add(self.model, response.usage, "ai_chat")
        output = response.parsed_output
        if response.stop_reason == "refusal" or output is None:
            raise AiChatError("reply was refused or unparsable", usage.as_dict())
        answer = output.answer.strip()
        if not answer:
            raise AiChatError("empty reply", usage.as_dict())
        return ChatReply(answer=answer, concerns=concerns_of(output), token_usage=usage.as_dict())


# 仮の返事が見つける言葉（開発と E2E で、運営に知らせる流れを確かめるため）
_MOCK_CONCERN_WORDS: tuple[tuple[str, ConcernCategory], ...] = (
    ("投資", "solicitation"),
    ("勉強会", "solicitation_sign"),
    ("ばか", "harassment"),
)


class MockAiChatResponder:
    """LLM を使わない仮の返事（開発とテスト用。本番では使わない）。同じ入力からは同じ返事を返す。"""

    name = "mock"
    version = "0.1.0"

    def reply(self, context: AiChatContext, question: str) -> ChatReply:
        name = context.owner.display_name or "本人"
        casual = (context.owner.style or {}).get("tone") == "casual"
        first = context.owner.persona_text.split("。")[0].strip()
        intro = f"{first}。" if first else ""
        if casual:
            answer = f"{name}のAIだよ。{intro}くわしいことは、{name}に直接聞いてみてね。"
        else:
            answer = (
                f"{name}さんのAIです。{intro}くわしいことは、{name}さん本人に聞いてみてください。"
            )
        concerns = [
            Concern(category=category, excerpt=question[:40])
            for word, category in _MOCK_CONCERN_WORDS
            if word in question
        ]
        return ChatReply(
            answer=answer,
            concerns=concerns,
            token_usage={"total_tokens": 0, "llm_calls": 0, "models": {}, "by_kind": {}},
        )


__all__ = [
    "AiChatContext",
    "AiChatError",
    "AiChatOutput",
    "AiChatResponder",
    "ChatExchange",
    "ChatReply",
    "ClaudeAiChatResponder",
    "MockAiChatResponder",
]
