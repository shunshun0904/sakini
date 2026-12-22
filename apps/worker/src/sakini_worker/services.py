"""内部API と日次バッチが使う処理（ペルソナの生成、サンプル会話）。"""

from collections.abc import Iterable
from dataclasses import dataclass, replace
from datetime import date
from typing import Any

from sakini_worker.engine import (
    ConversationEngine,
    EngineConfig,
    NightConfig,
    NightResult,
    PersonaInput,
    SessionResult,
    Turn,
)
from sakini_worker.persona.base import PersonaGenerator, ProfileFacts
from sakini_worker.persona.questions import (
    clean_answer,
    missing_required,
    option_labels,
    questions_by_id,
)
from sakini_worker.prefectures import prefecture_label
from sakini_worker.repository import Repository
from sakini_worker.safety import find_unsafe_content_in_messages, one_line, redact_free_text

# 質問票の自由記述（人物像を作る前に、連絡先と AI への指示らしき表現を取り除く）
FREE_TEXT_QUESTIONS = ("self_intro", "values_note", "dealbreakers_note", "avoid_topics")


def sanitize_answers(answers: dict[str, Any]) -> dict[str, Any]:
    """質問票の定義に合う回答だけを残し、自由記述から、連絡先と AI への指示らしき表現を取り除く
    （元の回答は変えない）。"""
    cleaned = {
        qid: value
        for qid, question in questions_by_id().items()
        if qid in answers and (value := clean_answer(question, answers[qid])) is not None
    }
    for key in FREE_TEXT_QUESTIONS:
        value = cleaned.get(key)
        if isinstance(value, str) and value:
            text = redact_free_text(value)
            # 自己紹介のほかは、指示の1行の中に入るので、改行をなくす
            cleaned[key] = text if key == "self_intro" else one_line(text)
    return cleaned


def sanitize_voice_requests(requests: Iterable[str]) -> list[str]:
    """「私らしくない」の希望（設計判断 251）のうち、話し方に入れてよいもの。

    連絡先・連絡先の交換への誘い・AI への指示の書き込みがある希望は、部分ではなく1つごと落とす。
    かぎかっこは、指示の行の中で希望を区切るのに使うので、希望の中からは除く
    """
    cleaned = []
    for request in requests:
        text = one_line(request)
        if not text or find_unsafe_content_in_messages([text]):
            continue
        cleaned.append(text.translate(str.maketrans("「」『』", "    ")).strip())
    return [text for text in cleaned if text]


class NotFoundError(Exception):
    pass


class PreconditionError(Exception):
    pass


class UnsafeConversationError(Exception):
    """会話に連絡先などが含まれていたため破棄した（使ったトークン数は記録に残す）。"""

    def __init__(self, message: str, token_usage: dict[str, Any] | None = None) -> None:
        super().__init__(message)
        self.token_usage = dict(token_usage or {})


def age_on(birth_date: str | None, today: date | None = None) -> int | None:
    if not birth_date:
        return None
    born = date.fromisoformat(birth_date)
    today = today or date.today()
    return today.year - born.year - ((today.month, today.day) < (born.month, born.day))


def persona_to_api(row: dict[str, Any]) -> dict[str, Any]:
    """agent_personas の行を、Web・アプリ向けの形（packages/shared の personaSchema）にする。"""
    return {
        "id": row["id"],
        "version": row["version"],
        "personaText": row["persona_text"],
        "hardConstraints": row.get("hard_constraints") or {},
        "style": row.get("style") or {},
        "generator": {"name": row["generator_name"], "version": row["generator_version"]},
        "createdAt": row["created_at"],
    }


def generate_persona(repo: Repository, generator: PersonaGenerator, user_id: str) -> dict[str, Any]:
    profile = repo.get_profile(user_id)
    if profile is None:
        raise NotFoundError("profile not found")
    answers = sanitize_answers(repo.get_answers(user_id))
    if missing := missing_required(answers):
        raise PreconditionError(f"questionnaire incomplete: {', '.join(missing)}")
    persona = generator.generate(profile, answers)
    # 本人の希望は話し方にだけ入れる（人物像の文 persona_text はお相手にも見えるので、入れない）
    if requests := sanitize_voice_requests(repo.get_voice_requests(user_id)):
        persona = replace(persona, style={**persona.style, "requests": requests})
    row = repo.create_persona_version(user_id, persona, generator.name, generator.version)
    return persona_to_api(row)


def persona_input(
    user_id: str,
    display_name: str,
    persona_row: dict[str, Any],
    age: int | None,
    prefecture: str | None,
) -> PersonaInput:
    """DB のペルソナに、実行時点の年齢と居住地を足して会話エンジンへ渡す形にする。"""
    hard = dict(persona_row.get("hard_constraints") or {})
    hard["age"] = age
    hard["prefecture"] = prefecture
    return PersonaInput(
        user_id=user_id,
        persona_text=persona_row.get("persona_text", ""),
        hard_constraints=hard,
        style=persona_row.get("style") or {},
        display_name=display_name,
    )


@dataclass(frozen=True)
class SampleCounterpart:
    persona: PersonaInput
    summary: str


_TEST_NAMES = {"female": "ハルカ", "male": "ミナト", "other": "ソラ"}


def _test_persona_text(name: str, age: int, prefecture: str, interests: list[str]) -> str:
    labels = "、".join(option_labels("interests", list(dict.fromkeys(interests))))
    return (
        f"{name}さんは、サンプル会話のためにSakiniが用意した架空の人物です。"
        f"{prefecture_label(prefecture)}に住む{age}歳の会社員で、休日は{labels}を楽しんでいます。"
        "穏やかで聞き上手な性格で、相手の話に興味を持って質問するのが好きです。"
        "たばこは吸わず、お酒はときどき飲む程度です。"
        "結婚や子どもについては、いい人がいれば相手と相談しながら考えたいと思っています。"
        "家族や趣味の時間を大切にしていて、連絡は2〜3日に1回くらいのペースが心地よいと感じています。"
    )


def build_test_counterpart(me: PersonaInput) -> SampleCounterpart:
    """サンプル会話用の架空の相手。本人の希望条件に合う人物にする（保存しない）。"""
    hard = me.hard_constraints
    gender = hard.get("seeking_gender") or "other"
    age_range = hard.get("age_range") or {}
    age = (age_range.get("min", 28) + age_range.get("max", 35)) // 2 if age_range else 30
    prefectures = hard.get("prefectures") or ["13"]
    prefecture = prefectures[0]
    style = me.style or {}
    interests = [*list(style.get("interests") or [])[:2], "movies", "gourmet"]
    persona = PersonaInput(
        user_id="test-counterpart",
        persona_text=_test_persona_text(
            _TEST_NAMES.get(gender, "ソラ"), age, prefecture, interests
        ),
        hard_constraints={
            "gender": gender,
            "seeking_gender": hard.get("gender"),
            "age": age,
            "prefecture": prefecture,
            "age_range": {"min": 18, "max": 70},
            "prefectures": [hard.get("prefecture")] if hard.get("prefecture") else [],
            "smoking": "never",
            "partner_smoking": "any",
            "wants_children": "undecided",
            "children_dealbreaker": False,
        },
        style={
            "tone": "polite",
            "message_length": "medium",
            "emoji": "sometimes",
            "humor": "medium",
            "interests": list(dict.fromkeys(interests)),
            "values": {
                "life_priorities": ["family", "hobbies"],
                "weekend_style": "both",
                "contact_frequency": "few_days",
                "marriage_intent": (style.get("values") or {}).get("marriage_intent")
                or "if_right_person",
            },
        },
        display_name=_TEST_NAMES.get(gender, "ソラ"),
    )
    summary = f"AIが用意した架空の相手・{age}歳・{prefecture_label(prefecture)}"
    return SampleCounterpart(persona=persona, summary=summary)


def run_session_safely(
    engine: ConversationEngine, a: PersonaInput, b: PersonaInput, cfg: EngineConfig
) -> SessionResult:
    """会話を実行し、連絡先や AI への指示の書き込みがあれば破棄する（設計書「安全対策」）。"""
    result = engine.run(a, b, cfg)
    if kinds := find_unsafe_content_in_messages(m.content for m in result.messages):
        raise UnsafeConversationError(
            f"conversation contains unsafe content: {', '.join(kinds)}", result.token_usage
        )
    return result


def talk_night_safely(
    engine: ConversationEngine,
    a: PersonaInput,
    b: PersonaInput,
    history: list[Turn],
    cfg: NightConfig,
) -> NightResult:
    """数晩の会話の1晩分を話し、その晩の発言に連絡先や AI への指示の書き込みがあれば破棄する
    （run_session_safely と同じ検査。設計判断 197）。"""
    result = engine.talk_night(a, b, history, cfg)
    if kinds := find_unsafe_content_in_messages(m.content for m in result.messages):
        raise UnsafeConversationError(
            f"conversation contains unsafe content: {', '.join(kinds)}", result.token_usage
        )
    return result


def preview_session(
    repo: Repository, engine: ConversationEngine, user_id: str, threshold: float = 0.6
) -> dict[str, Any]:
    profile: ProfileFacts | None = repo.get_profile(user_id)
    if profile is None:
        raise NotFoundError("profile not found")
    persona_row = repo.get_active_persona(user_id)
    if persona_row is None:
        raise PreconditionError("no active persona")

    plan = repo.get_plan_limits("free") or {}
    cfg = EngineConfig(max_turns=int(plan.get("max_turns", 12)), score_threshold=threshold)

    me = persona_input(
        user_id, profile.display_name, persona_row, age_on(profile.birth_date), profile.prefecture
    )
    counterpart = build_test_counterpart(me)
    result = run_session_safely(engine, me, counterpart.persona, cfg)

    return {
        "engine": {"name": engine.name, "version": engine.version},
        "counterpart": {
            "displayName": counterpart.persona.display_name,
            "summary": counterpart.summary,
        },
        "messages": [
            {"turn": m.turn, "speaker": m.speaker, "content": m.content} for m in result.messages
        ],
        "judgment": {
            "decision": result.judgment_a.decision,
            "score": result.judgment_a.score,
            "reasons": list(result.judgment_a.reasons),
        },
    }
