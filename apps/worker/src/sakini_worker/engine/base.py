"""会話エンジンの境界（設計書「会話エンジン（簡易版）のインターフェース」）。

初回リリースで固定するのは「ペルソナ2つを入れると、会話ログと双方の判定が返る」という境界だけ。
中身（LLM の呼び方、会話の進め方、プロンプト）は研究開発で何度差し替えても、
バッチと画面は変更しない。

AIマッチングのあと数晩かけて AI どうしが話す流れ（設計判断 197）では、日次バッチが毎晩
talk_night を呼ぶ。前の晩までの発言を入れると、その晩の発言と、その晩の安全の確かめで見つかった
内容と、最後の晩なら双方の判定（AIの感想）が返る。run（1回で話し終える会話）は、サンプル会話と
評価で使う
"""

from dataclasses import dataclass, field
from typing import Literal, Protocol, runtime_checkable

from sakini_worker.safety import safe_name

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

    def __post_init__(self) -> None:
        # 名前は、人物像と違い、区切りのタグの外（指示の本文）に入る。使う所が多いので、
        # 作るときに整える（設計判断 237）
        object.__setattr__(self, "display_name", safe_name(self.display_name))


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


@dataclass(frozen=True)
class NightConfig:
    """数晩の会話（設計判断 197）の、1晩分の設定。"""

    day: int  # 何晩目か（1から）
    talk_days: int  # 会話の晩の数
    turns: int  # 1晩の発言の数（a と b が交互に話す。turn は1晩目からの通し番号）
    score_threshold: float = 0.6  # 最後の晩の判定で OK とみなす score の下限
    seed: int | None = None  # 再現実験用

    @property
    def final(self) -> bool:
        """最後の晩か（判定＝AIの感想を作る）。"""
        return self.day >= self.talk_days


def speaker_of(turn: int) -> Speaker:
    """turn 番目の発言をする側（a が先に話し、晩をまたいでも交互に話す）。"""
    return "a" if turn % 2 == 0 else "b"


@dataclass(frozen=True)
class SpeakerConcern:
    """会話に出るべきでない内容と、それを話した側（設計判断 101・197）。"""

    speaker: Speaker
    category: ConcernCategory
    excerpt: str  # 該当する発言の抜き書き


@dataclass(frozen=True)
class NightResult:
    """数晩の会話の、1晩分の結果。"""

    messages: list[Turn]  # その晩の発言（turn は1晩目からの通し番号）
    # その晩の安全の確かめで見つかった、その晩の発言の会話に出るべきでない内容
    concerns: list[SpeakerConcern]
    # 最後の晩の、双方の判定（AIの感想）。最後の晩でないときと、安全の確かめで見せてはいけない内容が
    # 見つかったとき（判定を作らない）は None
    judgment_a: Judgment | None
    judgment_b: Judgment | None
    token_usage: dict

    def judgment_concerns(self) -> list[SpeakerConcern]:
        """判定の AI が見つけた内容を、話した側（判定した側の相手）に結び付けて返す。"""
        found: list[SpeakerConcern] = []
        for other, judgment in (("b", self.judgment_a), ("a", self.judgment_b)):
            if judgment is None:
                continue
            found += [
                SpeakerConcern(speaker=other, category=c.category, excerpt=c.excerpt)
                for c in judgment.concerns
            ]
        return found

    def all_concerns(self) -> list[SpeakerConcern]:
        """安全の確かめと判定で見つかった内容を、重ねずに並べる。"""
        return list(dict.fromkeys([*self.concerns, *self.judgment_concerns()]))

    def blocking_concerns(self) -> list[SpeakerConcern]:
        """本人に見せてはいけない内容（知らせるだけの種類＝勧誘の前ぶれのほか）。
        1つでもあれば、その晩の発言を見せずに会話を終える（設計判断 101・197）。"""
        return [c for c in self.all_concerns() if c.category not in NOTIFY_ONLY_CONCERNS]


@runtime_checkable
class ConversationEngine(Protocol):
    name: str  # 例: "simple"
    version: str  # 例: "0.1.0"
    # 数晩の会話で記録する版（例: "0.1.0+talk-v1"。設計判断 197）
    talk_version: str

    def run(self, a: PersonaInput, b: PersonaInput, cfg: EngineConfig) -> SessionResult: ...

    def talk_night(
        self, a: PersonaInput, b: PersonaInput, history: list[Turn], cfg: NightConfig
    ) -> NightResult:
        """前の晩までの発言（history。turn は 0 からの通し番号で、毎晩 cfg.turns 個ずつ）に続けて、
        その晩の発言を cfg.turns 個作り、その晩の発言を確かめる。最後の晩は判定も作る。"""
        ...


def check_night_history(history: list[Turn], cfg: NightConfig) -> None:
    """前の晩までの発言が、cfg の晩の数・発言の数と合うか（合わなければ ValueError）。"""
    if cfg.turns < 1 or cfg.talk_days < 1 or not 1 <= cfg.day <= cfg.talk_days:
        raise ValueError(f"invalid night: day {cfg.day} of {cfg.talk_days}, {cfg.turns} turns")
    expected = list(range((cfg.day - 1) * cfg.turns))
    if [t.turn for t in history] != expected:
        raise ValueError("history must hold every turn of the previous nights")
    if any(t.speaker != speaker_of(t.turn) for t in history):
        raise ValueError("speakers must alternate from a")
