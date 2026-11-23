from sakini_worker.persona import ProfileFacts, TemplatePersonaGenerator
from sakini_worker.persona.questions import missing_required, required_question_ids

from .fakes import complete_answers

PROFILE = ProfileFacts(
    user_id="11111111-1111-1111-1111-111111111111",
    display_name="さくら",
    gender="female",
    seeking_gender="male",
    birth_date="1995-04-01",
    prefecture="13",
)


def test_generates_readable_persona_text_with_labels() -> None:
    persona = TemplatePersonaGenerator().generate(PROFILE, complete_answers())
    assert persona.persona_text.startswith("さくらさんの代わりに話すAIです。")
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
