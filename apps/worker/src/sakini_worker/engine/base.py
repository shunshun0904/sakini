"""会話エンジンの境界（設計書「会話エンジン（簡易版）のインターフェース」）。

初回リリースで固定するのは「ペルソナ2つを入れると、会話ログと双方の判定が返る」という境界だけ。
中身（LLM の呼び方、LangGraph のグラフ、プロンプト）は研究開発で何度差し替えても、
バッチと画面は変更しない。
"""

from dataclasses import dataclass, field
from typing import Literal, Protocol, runtime_checkable

Speaker = Literal["a", "b"]
Decision = Literal["ok", "ng"]
# 会話に出るべきでない内容の種類（設計判断 101。DB の enum conversation_flag_category と合わせる）
ConcernCategory = Literal[
    "solicitation", "discrimination", "sexual", "harassment", "minor", "solicitation_sign"
]
CONCERN_CATEGORIES: tuple[ConcernCategory, ...] = (
    # 勧誘・売り込み（投資・副業・ネットワークビジネス・宗教・ほかのサービス・お金の話）
    "solicitation",
    "discrimination",  # 差別
    "sexual",  # 性的な内容
    "harassment",  # 攻撃的な言い方
    "minor",  # 18歳未満の疑い
    # 勧誘の前ぶれ（副業・投資の勉強会の主宰など、まだ誘っていない話。
    # 判定の指示 v4 から。設計判断 104）
    "solicitation_sign",
)
# 運営に知らせるだけで、判定を NG にしない種類（オーナーの判断。設計判断 104）
NOTIFY_ONLY_CONCERNS = frozenset({"solicitation_sign"})
# 運営への通知と、判定の理由に使う呼び方（Web の CONVERSATION_FLAG_CATEGORIES と合わせる）
CONCERN_LABELS: dict[str, str] = {
    "solicitation": "勧誘・売り込み",
    "discrimination": "差別",
    "sexual": "性的な内容",
    "harassment": "攻撃的な言い方",
    "minor": "18歳未満の疑い",
    "solicitation_sign": "勧誘の前ぶれ",
}


@dataclass(frozen=True)
class PersonaInput:
    user_id: str
    persona_text: str  # 質問票から生成した自己紹介・価値観
    hard_constraints: dict  # 譲れない条件（喫煙、子ども希望など）
    style: dict  # 口調、文の長さ、絵文字の有無
    display_name: str = ""  # 会話の中で名乗る名前（ニックネーム）


@dataclass(frozen=True)
class EngineConfig:
    max_turns: int = 12  # T：1回の会話の最大ターン数
    score_threshold: float = 0.6  # OK とみなす score の下限
    seed: int | None = None  # 再現実験用


@dataclass(frozen=True)
class Turn:
    turn: int
    speaker: Speaker
    content: str


@dataclass(frozen=True)
class Concern:
    """判定の AI が見つけた、相手の AI の発言の、会話に出るべきでない内容（設計判断 101）。"""

    category: ConcernCategory
    excerpt: str  # 該当する発言の抜き書き


@dataclass(frozen=True)
class Judgment:
    decision: Decision
    score: float
    reasons: list[str] = field(default_factory=list)
    # 相手の AI の発言の、会話に出るべきでない内容（判定の指示 v3 から。運営に知らせる）
    concerns: list[Concern] = field(default_factory=list)


@dataclass(frozen=True)
class SessionResult:
    messages: list[Turn]  # turn, speaker, content
    judgment_a: Judgment  # decision(ok/ng), score, reasons
    judgment_b: Judgment
    token_usage: dict


@runtime_checkable
class ConversationEngine(Protocol):
    name: str  # 例: "simple"
    version: str  # 例: "0.1.0"

    def run(self, a: PersonaInput, b: PersonaInput, cfg: EngineConfig) -> SessionResult: ...
