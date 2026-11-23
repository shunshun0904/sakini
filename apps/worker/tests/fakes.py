"""テスト用の偽の Repository（DB を使わない）。"""

import uuid
from datetime import UTC, datetime
from typing import Any

from sakini_worker.persona.base import GeneratedPersona, ProfileFacts


def complete_answers(**overrides: Any) -> dict[str, Any]:
    answers: dict[str, Any] = {
        "display_name": "さくら",
        "gender": "female",
        "seeking_gender": "male",
        "occupation": "employee",
        "marital_history": "never",
        "has_children": "none",
        "smoking": "never",
        "drinking": "sometimes",
        "holidays": "weekends",
        "interests": ["travel", "gourmet"],
        "self_intro": (
            "都内でデザインの仕事をしています。休日はカフェ巡りや美術館に行くことが多いです。"
        ),
        "partner_age_range": {"min": 28, "max": 40},
        "partner_prefectures": ["13", "14"],
        "partner_smoking": "non_smoker_only",
        "wants_children": "yes",
        "children_dealbreaker": True,
        "marriage_intent": "within_3_years",
        "life_priorities": ["family", "work"],
        "money_style": "balanced",
        "weekend_style": "both",
        "contact_frequency": "few_days",
        "housework": "discuss",
        "relationship_pace": "normal",
        "tone": "polite",
        "message_length": "medium",
        "emoji": "sometimes",
        "humor": "medium",
    }
    answers.update(overrides)
    return answers


class FakeRepository:
    def __init__(self) -> None:
        self.profiles: dict[str, ProfileFacts] = {}
        self.answers: dict[str, dict[str, Any]] = {}
        self.personas: list[dict[str, Any]] = []
        self.settings: dict[str, Any] = {"judgment_score_threshold": 0.6}

    def add_user(self, user_id: str, answers: dict[str, Any] | None = None, **profile: Any) -> None:
        self.profiles[user_id] = ProfileFacts(
            user_id=user_id,
            display_name=profile.get("display_name", "さくら"),
            gender=profile.get("gender", "female"),
            seeking_gender=profile.get("seeking_gender", "male"),
            birth_date=profile.get("birth_date", "1995-04-01"),
            prefecture=profile.get("prefecture", "13"),
        )
        self.answers[user_id] = answers if answers is not None else complete_answers()

    def get_profile(self, user_id: str) -> ProfileFacts | None:
        return self.profiles.get(user_id)

    def get_answers(self, user_id: str) -> dict[str, Any]:
        return dict(self.answers.get(user_id, {}))

    def get_active_persona(self, user_id: str) -> dict[str, Any] | None:
        for row in reversed(self.personas):
            if row["user_id"] == user_id and row["is_active"]:
                return row
        return None

    def create_persona_version(
        self, user_id: str, persona: GeneratedPersona, generator_name: str, generator_version: str
    ) -> dict[str, Any]:
        version = 1 + sum(1 for p in self.personas if p["user_id"] == user_id)
        for p in self.personas:
            if p["user_id"] == user_id:
                p["is_active"] = False
        row = {
            "id": str(uuid.uuid4()),
            "user_id": user_id,
            "version": version,
            "persona_text": persona.persona_text,
            "hard_constraints": persona.hard_constraints,
            "style": persona.style,
            "is_active": True,
            "generator_name": generator_name,
            "generator_version": generator_version,
            "created_at": datetime.now(UTC).isoformat(),
        }
        self.personas.append(row)
        return row

    def get_plan_limits(self, plan: str) -> dict[str, Any] | None:
        return {"plan": plan, "daily_sessions": 3, "max_turns": 12, "proposal_ttl_hours": 72}

    def get_setting(self, key: str) -> Any:
        return self.settings.get(key)

    def count_matching_targets(self) -> int:
        return len(self.profiles)
