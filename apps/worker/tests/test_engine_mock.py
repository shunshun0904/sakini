from sakini_worker.engine import EngineConfig, PersonaInput, get_engine
from sakini_worker.engine.base import ConversationEngine


def persona(user_id: str, **hard: object) -> PersonaInput:
    base_hard = {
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
    base_hard.update(hard)
    return PersonaInput(
        user_id=user_id,
        persona_text="",
        hard_constraints=base_hard,
        style={
            "tone": "polite",
            "emoji": "none",
            "message_length": "medium",
            "interests": ["travel", "gourmet"],
            "values": {
                "marriage_intent": "within_3_years",
                "contact_frequency": "few_days",
                "life_priorities": ["family"],
                "weekend_style": "both",
            },
        },
        display_name=user_id,
    )


A = persona("ひより")
B = persona("みなと", gender="male", seeking_gender="female", age=33, prefecture="14")


def test_engine_satisfies_protocol() -> None:
    engine = get_engine("mock")
    assert isinstance(engine, ConversationEngine)
    assert (engine.name, engine.version) == ("mock", "0.1.0")


def test_conversation_alternates_and_respects_max_turns() -> None:
    result = get_engine("mock").run(A, B, EngineConfig(max_turns=6))
    assert [m.turn for m in result.messages] == [0, 1, 2, 3, 4, 5]
    assert [m.speaker for m in result.messages] == ["a", "b", "a", "b", "a", "b"]
    assert "ひよりの代わりにお話しします" in result.messages[0].content


def test_same_input_gives_same_result() -> None:
    engine = get_engine("mock")
    assert engine.run(A, B, EngineConfig()) == engine.run(A, B, EngineConfig())


def test_compatible_pair_is_ok_on_both_sides() -> None:
    result = get_engine("mock").run(A, B, EngineConfig())
    assert result.judgment_a.decision == "ok"
    assert result.judgment_b.decision == "ok"
    assert any("共通の趣味" in r for r in result.judgment_a.reasons)
    assert result.token_usage["llm_calls"] == 0


def test_dealbreaker_makes_ng_with_reason() -> None:
    smoker = persona("みなと", gender="male", seeking_gender="female", age=33, smoking="often")
    picky = persona("ひより", partner_smoking="non_smoker_only")
    result = get_engine("mock").run(picky, smoker, EngineConfig())
    assert result.judgment_a.decision == "ng"
    assert result.judgment_a.reasons == ["譲れない条件：たばこを吸わない人が条件だが、相手は吸う"]


def test_casual_tone_changes_wording() -> None:
    casual = PersonaInput(**{**A.__dict__, "style": {**A.style, "tone": "casual"}})
    result = get_engine("mock").run(casual, B, EngineConfig(max_turns=1))
    assert result.messages[0].content.startswith("はじめまして！")
