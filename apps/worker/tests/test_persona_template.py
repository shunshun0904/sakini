from sakini_worker.engine.prompts import DEFAULT_STRICTNESS, STRICTNESS_LEVELS, strictness_of
from sakini_worker.persona import ProfileFacts, TemplatePersonaGenerator
from sakini_worker.persona.base import without_daily
from sakini_worker.persona.questions import (
    load_questionnaire,
    missing_required,
    questions_by_id,
    required_question_ids,
)

from .fakes import complete_answers

PROFILE = ProfileFacts(
    user_id="11111111-1111-1111-1111-111111111111",
    display_name="ひより",
    gender="female",
    seeking_gender="male",
    birth_date="1995-04-01",
    prefecture="13",
)


def test_generates_readable_persona_text_with_labels() -> None:
    persona = TemplatePersonaGenerator().generate(PROFILE, complete_answers())
    assert persona.persona_text.startswith("ひよりさんの代わりに話すAIです。")
    assert "旅行、グルメ・カフェ" in persona.persona_text
    assert "28〜40歳" in persona.persona_text
    assert "東京都・神奈川県" in persona.persona_text
    assert "吸わない人がいい（譲れない）" in persona.persona_text


def test_extracts_hard_constraints_and_style() -> None:
    persona = TemplatePersonaGenerator().generate(PROFILE, complete_answers())
    assert persona.hard_constraints["seeking_gender"] == "male"
    assert persona.hard_constraints["age_range"] == {"min": 28, "max": 40}
    assert persona.hard_constraints["partner_smoking"] == "non_smoker_only"
    assert persona.hard_constraints["children_dealbreaker"] is True
    assert persona.style["tone"] == "polite"
    assert persona.style["interests"] == ["travel", "gourmet"]
    assert persona.style["values"]["marriage_intent"] == "within_3_years"


def test_required_questions_come_from_shared_definition() -> None:
    required = required_question_ids()
    assert "self_intro" in required
    assert "dealbreakers_note" not in required
    assert missing_required(complete_answers()) == []
    assert missing_required(complete_answers(tone="", interests=[])) == ["interests", "tone"]


def test_partner_prefectures_are_summarized() -> None:
    every = [f"{n:02d}" for n in range(1, 48)]
    nationwide = TemplatePersonaGenerator().generate(
        PROFILE, complete_answers(partner_prefectures=every)
    )
    assert "お相手の希望：" in nationwide.persona_text
    assert "全国" in nationwide.persona_text
    assert "北海道" not in nationwide.persona_text

    kanto_and_yamanashi = ["08", "09", "10", "11", "12", "13", "14", "19"]
    many = TemplatePersonaGenerator().generate(
        PROFILE, complete_answers(partner_prefectures=kanto_and_yamanashi)
    )
    assert "茨城県・栃木県・群馬県・埼玉県・千葉県・東京都 ほか2件" in many.persona_text


def test_style_keeps_the_chosen_strictness_only_when_it_is_an_option() -> None:
    # 厳密さとノリの段階（任意の設問。設計判断 226・230）。選んだときだけ style に入れ、
    # 選んでいない・選択肢にない値のときは入れない（会話の指示は既定のふつうになる）
    generator = TemplatePersonaGenerator()
    plain = generator.generate(PROFILE, complete_answers())
    assert "strictness" not in plain.style
    for level in STRICTNESS_LEVELS:
        persona = generator.generate(PROFILE, complete_answers(strictness=level))
        assert persona.style == {**plain.style, "strictness": level}
        assert strictness_of(persona.style) == level
        # 人物像の文章は変えない（話し方の表示は Web・アプリの personaStyleLabels）
        assert persona.persona_text == plain.persona_text
    for answer in (None, "", [], "loose", "STRICT", 1):
        persona = generator.generate(PROFILE, complete_answers(strictness=answer))
        assert "strictness" not in persona.style
        assert strictness_of(persona.style) == DEFAULT_STRICTNESS == "balanced"


def test_strictness_options_match_the_engine_levels() -> None:
    # 質問票（packages/shared が正）の選択肢と、会話の指示の段階（engine/prompts.py）をそろえる
    question = questions_by_id()["strictness"]
    assert question["type"] == "single" and question["required"] is False
    assert tuple(option["value"] for option in question["options"]) == STRICTNESS_LEVELS
    assert "strictness" not in required_question_ids()


def test_daily_answers_follow_the_persona_text() -> None:
    plain = TemplatePersonaGenerator().generate(PROFILE, complete_answers())
    assert "日々のこと" not in plain.persona_text
    persona = TemplatePersonaGenerator().generate(
        PROFILE, complete_answers(daily_season="winter", daily_rhythm="night")
    )
    assert persona.persona_text == f"{plain.persona_text}\n\n日々のこと：夜型／冬が好き"
    assert without_daily(persona.persona_text) == plain.persona_text
    assert persona.style == plain.style


def test_all_daily_answers_stay_short() -> None:
    # 30問すべてに答えても、会話の指示が長くなりすぎない（紹介文とあわせて1,000字ほど）
    longest = {
        q["id"]: max(q["options"], key=lambda o: len(o["phrase"]))["value"]
        for q in load_questionnaire()["daily"]
    }
    persona = TemplatePersonaGenerator().generate(PROFILE, complete_answers(**longest))
    tail = persona.persona_text.split("日々のこと：")[1]
    assert tail.count("／") == 29
    assert len(tail) <= 600
