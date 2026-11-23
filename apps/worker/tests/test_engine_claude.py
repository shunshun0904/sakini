from types import SimpleNamespace

import pytest

from sakini_worker.config import Settings
from sakini_worker.engine import EngineConfig, PersonaInput, get_engine
from sakini_worker.engine.base import ConversationEngine
from sakini_worker.engine.claude import EngineError, JudgmentOutput, SimpleClaudeEngine
from sakini_worker.engine.prompts import END_MARKER

from .fake_anthropic import FakeAnthropic, FakeMessages, text_response


def persona(user_id: str, name: str, **hard: object) -> PersonaInput:
    base = {
        "gender": "female",
        "seeking_gender": "male",
        "age": 30,
        "prefecture": "13",
        "age_range": {"min": 25, "max": 40},
        "prefectures": ["13", "14"],
        "smoking": "never",
        "partner_smoking": "any",
        "wants_children": "yes",
        "children_dealbreaker": False,
    }
    base.update(hard)
    return PersonaInput(
        user_id=user_id,
        persona_text=f"{name}さんは都内で働く会社員です。",
        hard_constraints=base,
        style={"tone": "polite", "message_length": "medium", "emoji": "none", "humor": "medium"},
        display_name=name,
    )


A = persona("a", "さくら")
B = persona("b", "みなと", gender="male", seeking_gender="female", age=33, prefecture="14")

OK = JudgmentOutput(
    decision="ok", score=0.8, reasons=["共通の趣味で話が広がった", "将来の考えが近い"]
)


def engine_with(messages: FakeMessages) -> SimpleClaudeEngine:
    return SimpleClaudeEngine(client=FakeAnthropic(messages))


def test_satisfies_engine_protocol() -> None:
    engine = engine_with(FakeMessages(judgments=[OK, OK]))
    assert isinstance(engine, ConversationEngine)
    assert (engine.name, engine.version) == ("simple", "0.1.0")


def test_alternates_until_max_turns_then_judges_both_sides() -> None:
    messages = FakeMessages(judgments=[OK, OK])
    result = engine_with(messages).run(A, B, EngineConfig(max_turns=6))

    assert [m.speaker for m in result.messages] == ["a", "b", "a", "b", "a", "b"]
    assert [m.turn for m in result.messages] == [0, 1, 2, 3, 4, 5]
    assert len(messages.create_calls) == 6
    assert len(messages.parse_calls) == 2
    assert result.judgment_a.decision == "ok"
    assert result.judgment_b.decision == "ok"
    usage = result.token_usage
    assert usage["llm_calls"] == 8
    assert usage["input_tokens"] == 6 * 100 + 2 * 200
    assert usage["output_tokens"] == 6 * 20 + 2 * 40
    assert usage["cache_read_input_tokens"] == 6 * 30
    assert usage["models"] == {"claude-haiku-5-5": 8}


def test_each_agent_sees_its_own_side_and_requests_are_cacheable() -> None:
    messages = FakeMessages(judgments=[OK, OK])
    engine_with(messages).run(A, B, EngineConfig(max_turns=3))
    first, second, third = messages.create_calls

    # 話し始める側：最初は会話開始の案内だけ
    assert first["model"] == "claude-haiku-5-5"
    assert first["thinking"] == {"type": "disabled"}
    assert first["cache_control"] == {"type": "ephemeral"}
    assert "さくらさん本人の代わりに" in first["system"]
    assert "個人を特定できる情報は話さない" in first["system"]
    assert [m["role"] for m in first["messages"]] == ["user"]

    # 話しかけられる側：相手の発言は user として届く
    assert "みなとさん本人の代わりに" in second["system"]
    assert [m["role"] for m in second["messages"]] == ["user"]
    assert second["messages"][0]["content"].endswith("発言0です。")

    # 2回目の発言：自分の発言は assistant、前回までの並びはそのまま（キャッシュが効く）
    assert [m["role"] for m in third["messages"]] == ["user", "assistant", "user"]
    assert third["messages"][:1] == first["messages"]
    assert third["system"] == first["system"]


def test_end_marker_stops_the_conversation_early() -> None:
    def reply(n: int, _kwargs: dict) -> SimpleNamespace:
        return text_response(
            f"今日はありがとうございました。{END_MARKER}" if n == 3 else f"発言{n}"
        )

    messages = FakeMessages(reply=reply, judgments=[OK, OK])
    result = engine_with(messages).run(A, B, EngineConfig(max_turns=12))

    assert len(result.messages) == 4
    assert result.messages[-1].content == "今日はありがとうございました。"


def test_hard_constraint_conflict_forces_ng_even_if_the_model_says_ok() -> None:
    picky = persona("a", "さくら", partner_smoking="non_smoker_only")
    smoker = persona("b", "みなと", gender="male", seeking_gender="female", smoking="often")
    messages = FakeMessages(judgments=[OK, OK])
    result = engine_with(messages).run(picky, smoker, EngineConfig(max_turns=2))

    assert result.judgment_a.decision == "ng"
    assert result.judgment_a.score <= 0.2
    assert result.judgment_a.reasons[0] == "譲れない条件：たばこを吸わない人が条件だが、相手は吸う"
    assert result.judgment_b.decision == "ok"


def test_score_below_threshold_is_ng() -> None:
    low = JudgmentOutput(decision="ok", score=0.5, reasons=["話題は少し広がった"])
    messages = FakeMessages(judgments=[low, OK])
    result = engine_with(messages).run(A, B, EngineConfig(max_turns=2, score_threshold=0.6))
    assert result.judgment_a.decision == "ng"
    assert result.judgment_b.decision == "ok"


def test_judge_prompt_states_the_penalties_and_threshold() -> None:
    messages = FakeMessages(judgments=[OK, OK])
    engine_with(messages).run(A, B, EngineConfig(max_turns=2, score_threshold=0.7))
    call = messages.parse_calls[0]
    assert call["output_format"] is JudgmentOutput
    assert "同調しすぎない" in call["system"]
    assert "0.70以上" in call["system"]
    assert "あなた側（さくらさんのエージェント）：発言0です。" in call["messages"][0]["content"]


def test_refusal_stops_the_session() -> None:
    messages = FakeMessages(reply=lambda n, _k: text_response("", stop_reason="refusal"))
    with pytest.raises(EngineError):
        engine_with(messages).run(A, B, EngineConfig(max_turns=4))


def test_registry_builds_the_simple_engine_from_settings() -> None:
    settings = Settings(anthropic_api_key="test-key", conversation_model="claude-haiku-5-5")
    engine = get_engine("simple", settings)
    assert isinstance(engine, SimpleClaudeEngine)
    assert engine.conversation_model == "claude-haiku-5-5"
