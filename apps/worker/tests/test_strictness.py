"""厳密さとノリの段階（設計判断 226）のテスト。

段階は人物像の style の strictness（strict・balanced・playful）。質問票の任意の設問で本人が選び、
選んでいない人の人物像（段階のない人物像）は DEFAULT_STRICTNESS（ふつう。オーナーの判断 2026-12-13。
設計判断 230）。段階が効くのは、AIどうしの会話（サンプル会話と数日の会話）の指示だけで、AIとの会話
（人が相手のAIと話す）の指示は変えない（オーナーの判断 2026-12-12）。
"""

from dataclasses import replace

import pytest

from sakini_worker.engine import EngineConfig, NightConfig, PersonaInput
from sakini_worker.engine.claude import SimpleClaudeEngine
from sakini_worker.engine.prompts import (
    DEFAULT_STRICTNESS,
    STRICTNESS_FACTS,
    STRICTNESS_LEVELS,
    ai_chat_system_prompt,
    build_agent_system_prompt,
    build_agent_talk_system_prompt,
    first_person_rule,
    guesses_allowed,
    message_length_of,
    strictness_of,
    strictness_rules,
    talk_last_turn_note,
    talk_length_note,
)

from .fake_anthropic import FakeAnthropic, FakeMessages
from .test_engine_claude import OK, A, B
from .test_engine_talk import CLEAN, day_messages, history_of, talk

STRICT_RULE = (
    "- ひよりさんの人物像にない事実を作らない。分からないことは「本人に聞いてみます」と答える"
)


def at(person: PersonaInput, strictness: str | None) -> PersonaInput:
    """person の style に段階を入れた（None なら段階を外した）人物像。"""
    style = {key: value for key, value in (person.style or {}).items() if key != "strictness"}
    if strictness is not None:
        style["strictness"] = strictness
    return replace(person, style=style)


def test_strictness_of_reads_the_persona_style() -> None:
    assert STRICTNESS_LEVELS == ("strict", "balanced", "playful")
    # 段階を選んでいない人は、ふつう（オーナーの判断 2026-12-13。設計判断 230）
    assert DEFAULT_STRICTNESS == "balanced"
    for style in (None, {}, {"strictness": None}, {"strictness": "loose"}, {"strictness": 2}):
        assert strictness_of(style) == DEFAULT_STRICTNESS
    for level in STRICTNESS_LEVELS:
        assert strictness_of({"humor": "high", "strictness": level}) == level
    # 好みや気持ちを推し量ってよいのは、ふつうとノリ重視だけ（知らない値はきっちりと同じ）
    assert [guesses_allowed(level) for level in STRICTNESS_LEVELS] == [False, True, True]
    assert guesses_allowed("loose") is False


@pytest.mark.parametrize("version", ["v2", "v3"])
def test_strict_level_keeps_the_previous_prompt(version: str) -> None:
    # きっちりは、段階を入れる前（talk-v4 までの段階のない人物像）の文のまま
    assert STRICT_RULE in build_agent_system_prompt(version, at(A, "strict"), B, "a", 12).split(
        "\n"
    )
    assert strictness_rules("ひより", "strict") == [STRICT_RULE]
    assert strictness_rules("ひより", "loose") == [STRICT_RULE]
    assert "（書かれていないことは作らない）" in first_person_rule("ひより", "strict")
    assert talk_last_turn_note(False, "strict").endswith(
        "聞かれたことには、人物像に書かれている範囲で今日のうちに答え、"
        "「また次に」と次の日に持ち越さない。新しい質問はしないでください。）"
    )


@pytest.mark.parametrize("version", ["v2", "v3"])
def test_unset_level_uses_the_balanced_prompt(version: str) -> None:
    # 段階を選んでいない人（設問を足す前に作った人物像も）は、ふつうと同じ文
    # （talk-v5。設計判断 230）
    unset, balanced = at(A, None), at(A, "balanced")
    assert build_agent_system_prompt(version, unset, B, "a", 12) == (
        build_agent_system_prompt(version, balanced, B, "a", 12)
    )
    for day in (1, 2, 3):
        assert build_agent_talk_system_prompt(
            version, unset, B, day=day, talk_days=3, my_turns=3
        ) == build_agent_talk_system_prompt(version, balanced, B, day=day, talk_days=3, my_turns=3)
    assert STRICT_RULE not in build_agent_system_prompt(version, unset, B, "a", 12).split("\n")
    assert first_person_rule("ひより") == first_person_rule("ひより", "balanced")
    assert talk_last_turn_note(False) == talk_last_turn_note(False, "balanced")


@pytest.mark.parametrize("level", ["balanced", "playful"])
@pytest.mark.parametrize("version", ["v2", "v3"])
def test_other_levels_change_only_how_to_answer_what_the_persona_lacks(
    version: str, level: str
) -> None:
    strict = build_agent_system_prompt(version, at(A, "strict"), B, "a", 12).split("\n")
    loose = build_agent_system_prompt(version, at(A, level), B, "a", 12).split("\n")
    rules = strictness_rules("ひより", level)
    # 前からの1行を、段階の2行に置き換えるだけ（守ることの節の同じ場所）
    position = strict.index(STRICT_RULE)
    assert loose == strict[:position] + rules + strict[position + 1 :]
    style = loose.index("## 話し方（毎回の発言で必ず守る）")
    assert loose.index("## 守ること") < loose.index(rules[0]) < style
    # どの段階でも、本人についての事実は作らず、聞かれたら「本人に聞いてみます」と答える
    facts, guesses = rules
    assert facts.startswith("- ひよりさんについての事実（")
    assert STRICTNESS_FACTS in facts and "人物像にないものを作らない" in facts
    assert "「本人に聞いてみます」と答える" in facts
    # 好みや気持ちは、推測と分かる言い方で、人物像と食い違わない範囲で話す
    assert "推測と分かる言い方" in guesses and "人物像と食い違うことは言わない" in guesses
    if level == "balanced":
        assert "「たぶん〜」「〜だと思います」" in guesses
        assert "冗談" not in guesses
    else:
        assert "「たぶん〜かな」「〜だったら楽しそう」" in guesses
        assert "相手の冗談や「もしも」の話にも乗る" in guesses
    # 指示に出るのは自分の段階だけ（相手の段階では変わらない）
    assert build_agent_system_prompt(version, at(A, "strict"), at(B, level), "a", 12) == (
        "\n".join(strict)
    )


def test_v0_and_v1_sample_conversations_keep_their_prompts() -> None:
    # 段階が効くのは v2・v3（本番の既定は v2）。v0・v1 は評価で前の版と比べるために残している
    for version in ("v0", "v1"):
        assert build_agent_system_prompt(version, at(A, "playful"), B, "a", 12) == (
            build_agent_system_prompt(version, at(A, None), B, "a", 12)
        )


@pytest.mark.parametrize("level", ["balanced", "playful"])
def test_talk_prompt_follows_the_level(level: str) -> None:
    for version in ("v0", "v1", "v2", "v3"):  # 数日の会話は、どの版も v2 をもとにする
        for day in (1, 2, 3):
            system = build_agent_talk_system_prompt(
                version, at(A, level), B, day=day, talk_days=3, my_turns=3
            )
            lines = system.split("\n")
            assert STRICT_RULE not in lines
            assert all(rule in lines for rule in strictness_rules("ひより", level))
            # 一人称の1行は、書かれていない「事実」を作らない、にする（好みは推し量ってよい）
            assert lines.count(first_person_rule("ひより", level)) == 1
            assert "（書かれていない事実は作らない）" in system
            assert "（書かれていないことは作らない）" not in system
    assert "（書かれていないことは作らない）" in first_person_rule("ひより", "strict")


@pytest.mark.parametrize("level", ["balanced", "playful"])
def test_last_turn_note_follows_the_speakers_level(level: str) -> None:
    # 2日目：みなとさん（B）がその日の最後に話す。ひよりさん（A）はきっちりのまま
    messages = day_messages(2, [CLEAN])
    talk(messages).talk_night(
        at(A, "strict"), at(B, level), history_of(1), NightConfig(day=2, talk_days=3, turns=6)
    )
    a_calls, b_calls = messages.create_calls[0::2], messages.create_calls[1::2]
    # 今の本番の talk-v9 は、talk-v6 と同じく、長さの知らせの後に、字数を入れた区切りの案内を置く
    # （ふつう・長めの人は talk-v6 と同じ文。設計判断 233）
    length, chars = message_length_of(at(B, level).style)
    note = talk_last_turn_note(False, level, chars=chars)
    assert "聞かれたことには、人物像にない事実は作らずに今日のうちに答え" in note
    assert b_calls[-1]["messages"][-1]["content"] == (
        f"発言10です。\n\n{talk_length_note(length, chars)}\n\n{note}"
    )
    # 指示は話す人ごとに、その日の中で変わらない（プロンプトキャッシュが効く）
    days = {"day": 2, "talk_days": 3, "my_turns": 3}
    assert {call["system"] for call in a_calls} == {
        build_agent_talk_system_prompt("v2", at(A, "strict"), at(B, level), **days)
    }
    assert {call["system"] for call in b_calls} == {
        build_agent_talk_system_prompt("v2", at(B, level), at(A, "strict"), **days)
    }
    assert STRICT_RULE in a_calls[0]["system"].split("\n")
    # 最後の日の締めくくりの知らせは、段階で変えない
    assert talk_last_turn_note(True, level) == talk_last_turn_note(True)


def test_last_turn_note_keeps_the_previous_text_for_the_strict_speaker() -> None:
    messages = day_messages(2, [CLEAN])
    talk(messages).talk_night(
        at(A, "playful"), at(B, "strict"), history_of(1), NightConfig(day=2, talk_days=3, turns=6)
    )
    assert messages.create_calls[-1]["messages"][-1]["content"].endswith(
        "聞かれたことには、人物像に書かれている範囲で今日のうちに答え、"
        "「また次に」と次の日に持ち越さない。新しい質問はしないでください。"
        "ひと区切りの言葉を含めて100字以内にしてください。）"
    )


def test_sample_conversation_uses_each_speakers_level() -> None:
    messages = FakeMessages(judgments=[OK, OK])
    engine = SimpleClaudeEngine(client=FakeAnthropic(messages), agent_prompt="v2")
    engine.run(at(A, "playful"), at(B, "strict"), EngineConfig(max_turns=2))
    a_system, b_system = (call["system"] for call in messages.create_calls[:2])
    assert a_system == build_agent_system_prompt("v2", at(A, "playful"), at(B, "strict"), "a", 2)
    assert "相手の冗談や「もしも」の話にも乗る" in a_system
    assert "- みなとさんの人物像にない事実を作らない。" in b_system
    assert "もしも" not in b_system


def test_ai_chat_prompt_ignores_the_level() -> None:
    # 人が相手のAIと話す会話は、きっちりのまま（オーナーの判断 2026-12-12）
    for version in ("v1", "v2", "v3", "v4"):
        assert ai_chat_system_prompt(at(A, "playful"), "たける", "b", [], version=version) == (
            ai_chat_system_prompt(at(A, None), "たける", "b", [], version=version)
        )
