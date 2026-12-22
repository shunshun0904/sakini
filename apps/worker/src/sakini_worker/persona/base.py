"""ペルソナ生成の境界。LLM で生成する版に差し替えても、API とバッチは変えない。"""

from dataclasses import dataclass
from typing import Any, Protocol

from sakini_worker.safety import safe_name


@dataclass(frozen=True)
class ProfileFacts:
    """profiles から読む、ペルソナ生成に使う事実。"""

    user_id: str
    display_name: str
    gender: str | None
    seeking_gender: str | None
    birth_date: str | None
    prefecture: str | None

    def __post_init__(self) -> None:
        # 人物像を書く指示と人物像の文に入るので、作るときに整える（設計判断 237）
        object.__setattr__(self, "display_name", safe_name(self.display_name))


@dataclass(frozen=True)
class GeneratedPersona:
    persona_text: str  # 本人にも見せる要約で、会話エンジンが演じる人物像
    hard_constraints: dict[str, Any]  # 譲れない条件と、相手の条件の判定に使う本人の属性
    style: dict[str, Any]  # 話し方、話題、価値観（会話エンジンが会話を組み立てる材料）


class PersonaGenerator(Protocol):
    name: str
    version: str

    def generate(self, profile: ProfileFacts, answers: dict[str, Any]) -> GeneratedPersona: ...
