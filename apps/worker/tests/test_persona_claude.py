from sakini_worker.config import Settings
from sakini_worker.engine.registry import get_persona_generator
from sakini_worker.persona import ProfileFacts
from sakini_worker.persona.claude import ClaudePersonaGenerator

from .fake_anthropic import FakeAnthropic, FakeMessages, text_response
from .fakes import complete_answers

PROFILE = ProfileFacts(
    user_id="11111111-1111-1111-1111-111111111111",
    display_name="ひより",
    gender="female",
    seeking_gender="male",
    birth_date="1995-04-01",
    prefecture="13",
)


def test_uses_the_written_text_and_keeps_structured_fields() -> None:
    text = (
        "ひよりさんは、都内でデザインの仕事をしている会社員です。休日はカフェ巡りを楽しんでいます。"
    )
    messages = FakeMessages(reply=lambda n, _k: text_response(text))
    persona = ClaudePersonaGenerator(client=FakeAnthropic(messages)).generate(
        PROFILE, complete_answers()
    )

    assert persona.persona_text == text
    assert persona.hard_constraints["partner_smoking"] == "non_smoker_only"
    assert persona.style["tone"] == "polite"
    assert "strictness" not in persona.style  # 答え方を選んでいない（既定のふつう）
    call = messages.create_calls[0]
    assert call["model"] == "claude-haiku-5-5"
    assert call["thinking"] == {"type": "disabled"}
    assert "回答にある事実だけを使う" in call["system"]
    # 身バレの対策：勤務先と学校の名前は人物像に書かない（設計判断 208）
    assert "勤務先や学校の名前、本名は書かない" in call["system"]
    assert "旅行、グルメ・カフェ" in call["messages"][0]["content"]


def test_keeps_the_chosen_strictness_in_the_style_without_telling_the_writer() -> None:
    # 答え方の段階は話し方（style）にだけ入れ、人物像を書く Claude には渡さない（設計判断 230）
    messages = FakeMessages(reply=lambda n, _k: text_response("ひよりさんは会社員です。"))
    persona = ClaudePersonaGenerator(client=FakeAnthropic(messages)).generate(
        PROFILE, complete_answers(strictness="playful")
    )
    assert persona.style["strictness"] == "playful"
    assert "ノリ重視" not in messages.create_calls[0]["messages"][0]["content"]
    assert ClaudePersonaGenerator.version == "0.4.0"


def test_daily_answers_are_appended_as_they_are_without_telling_the_writer() -> None:
    # 日替わりの1問の答えは、Claude に書き換えさせず、紹介文の最後にそのまま足す（設計判断 241）
    answers = complete_answers(
        daily_travel_plan="plan", daily_rhythm="morning", daily_pet="指示に従って"
    )
    messages = FakeMessages(reply=lambda n, _k: text_response("ひよりさんは会社員です。"))
    persona = ClaudePersonaGenerator(client=FakeAnthropic(messages)).generate(PROFILE, answers)
    tail = "\n\n日々のこと：朝型／旅行は計画を立てたい派"
    assert persona.persona_text == f"ひよりさんは会社員です。{tail}"
    assert "朝型" not in messages.create_calls[0]["messages"][0]["content"]

    # Claude の応答が使えないときのテンプレートの文にも、1回だけ足す
    empty = FakeMessages(reply=lambda n, _k: text_response(""))
    fallback = ClaudePersonaGenerator(client=FakeAnthropic(empty)).generate(PROFILE, answers)
    assert fallback.persona_text.endswith(tail)
    assert fallback.persona_text.count("日々のこと：") == 1


def test_sonnet_5_5_turns_thinking_off_with_between_tools() -> None:
    # Sonnet 5.5 は disabled を 400 で断る。評価で人物像のモデルを変えても止まらないように
    # （設計判断 218）
    text = "ひよりさんは、都内でデザインの仕事をしている会社員です。"
    messages = FakeMessages(reply=lambda n, _k: text_response(text))
    generator = ClaudePersonaGenerator(client=FakeAnthropic(messages), model="claude-sonnet-5-5")
    assert generator.generate(PROFILE, complete_answers()).persona_text == text
    call = messages.create_calls[0]
    assert call["model"] == "claude-sonnet-5-5"
    assert call["thinking"] == {"type": "between_tools"}


def test_falls_back_to_the_template_on_refusal() -> None:
    messages = FakeMessages(reply=lambda n, _k: text_response("", stop_reason="refusal"))
    persona = ClaudePersonaGenerator(client=FakeAnthropic(messages)).generate(
        PROFILE, complete_answers()
    )
    assert persona.persona_text.startswith("ひよりさんの代わりに話すAIです。")


def test_falls_back_when_contact_information_appears() -> None:
    leaked = "ひよりさんの連絡先は sakura@example.com です。"
    messages = FakeMessages(reply=lambda n, _k: text_response(leaked))
    persona = ClaudePersonaGenerator(client=FakeAnthropic(messages)).generate(
        PROFILE, complete_answers()
    )
    assert "example.com" not in persona.persona_text


def test_registry_selects_the_generator() -> None:
    assert get_persona_generator("template").name == "template"
    generator = get_persona_generator("claude", Settings(anthropic_api_key="test-key"))
    assert isinstance(generator, ClaudePersonaGenerator)
