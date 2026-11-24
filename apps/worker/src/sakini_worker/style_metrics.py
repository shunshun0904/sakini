"""AI の話し方の数え方：本人の設定どおりに話しているか、どの AI も同じ話し方になっていないか。

評価セット（evals/conversation/style.py）と、運営のモニタリング（monitoring.py）で同じものを使う。
数え方は文字の並びによる目安で、形態素解析は使わない。目安の範囲は、会話の指示の言葉
（「1〜2文」「絵文字はときどき」など。engine/prompts.py）から決めたもの。
  1. 話し方の設定どおりか：長さ・口調・絵文字・冗談を、質問票の設定ごとに集計する
  2. 同じ会話で設定が違う2人の話し方が、設定どおりの向きに違うか
  3. 多くの人の AI が、同じ言い回しを使っていないか
  4. 相手にない自分の趣味を、会話で話題にしたか
  5. 人物像の文章に、回答にない性格の言葉（穏やか、誠実 など）が足されていないか
  6. 設定と大きくずれた AI（くだけた口調なのに、です・ますが半分以上 など）
"""

from __future__ import annotations

import re
import statistics
from collections import Counter, defaultdict
from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from typing import Any

from sakini_worker.persona.questions import option_label, questions_by_id

# 人物像を作る前に取り除きをかける、質問票の自由記述（性格の言葉が回答にあるかを見る）
FREE_TEXT_QUESTIONS = ("self_intro", "values_note", "dealbreakers_note", "avoid_topics")


@dataclass(frozen=True)
class Speaker:
    """1回の会話での、片側の AI。"""

    conversation: str  # 同じ会話を表す（評価はケースと回、本番は会話の id）
    side: str  # a / b
    person: str  # 同じ人を表す（評価はケースと側、本番は利用者の id）
    settings: Mapping[
        str, Any
    ]  # 話し方の設定と趣味（tone, message_length, emoji, humor, interests）
    partner_settings: Mapping[str, Any]
    messages: tuple[str, ...]
    persona_text: str | None = None  # Claude が書いた人物像（テンプレートのときは None）
    free_text: str = ""  # 本人の自由記述をつなげたもの


# ---------------------------------------------------------------- 発言を数える

_EMOJI_CHARS = "\U0001f000-\U0001faff\U00002600-\U000027bf\U00002b00-\U00002bff"
_VARIATION_SELECTOR = "\U0000fe0f"
_EMOJI = re.compile(f"[{_EMOJI_CHARS}]")
_SENTENCE_BREAK = re.compile(r"(?<=[。！？!?♪])|\n")
_WORDY = re.compile(r"[ぁ-んァ-ヶ一-龠々A-Za-z0-9０-９]")
# 文の終わりを見る前に、末尾の記号・絵文字・笑いを外す
_TRAILING = re.compile(
    f"[\\s。、！？!?…‥〜～ー♪☆★・)）」』{_EMOJI_CHARS}{_VARIATION_SELECTOR}笑wｗ]+$"
)
_POLITE_END = re.compile(
    r"(?:です|ます|でした|ました|ません|でしょう|ましょう|ください|ございます)"
    r"(?:か|ね|よ|よね|けど|が|し|から|ので|かね)?$"
)
_CASUAL_END = re.compile(
    r"(?:だ|だよ|だね|だな|だった|だよね|じゃん|じゃない|かな|かも|よね|よ|ね|な|の|わ|さ|って|けど"
    r"|た|てる|ない|る|う|い)$"
)
_LAUGH = re.compile(r"笑|[wｗ]{2,}|(?<![A-Za-z])[wｗ](?![A-Za-z])")
_QUESTION = re.compile(r"[？?]")


def sentences(text: str) -> list[str]:
    """文に分ける。絵文字や記号だけの切れ端は、前の文につなげる。"""
    out: list[str] = []
    for part in (p.strip() for p in _SENTENCE_BREAK.split(text)):
        if not part:
            continue
        if _WORDY.search(part) or not out:
            out.append(part)
        else:
            out[-1] += part
    return out


def ending_of(sentence: str) -> str:
    """polite（です・ます）、casual（だよ・だね など）、other（言い切らない文）。"""
    end = _TRAILING.sub("", sentence)
    if _POLITE_END.search(end):
        return "polite"
    if _CASUAL_END.search(end):
        return "casual"
    return "other"


def message_features(text: str) -> dict[str, int]:
    sents = sentences(text)
    endings = Counter(ending_of(s) for s in sents)
    return {
        "chars": len(re.sub(r"\s", "", text)),
        "sentences": len(sents),
        "emoji": len(_EMOJI.findall(text)),
        "laugh": len(_LAUGH.findall(text)),
        "exclaim": text.count("！") + text.count("!"),
        "questions": sum(
            1 for s in sents if _QUESTION.search(s) or _TRAILING.sub("", s).endswith("か")
        ),
        "polite": endings["polite"],
        "casual": endings["casual"],
    }


def agent_style(messages: Sequence[str]) -> dict[str, float | None]:
    """1人の AI の、1回の会話での話し方（発言あたりの平均など）。"""
    feats = [message_features(m) for m in messages]
    n = len(feats)
    if n == 0:
        return {
            "messages": 0,
            "chars_per_msg": 0.0,
            "sentences_per_msg": 0.0,
            "emoji_per_msg": 0.0,
            "humor_per_msg": 0.0,
            "question_share": 0.0,
            "polite_share": None,
        }
    total: Counter[str] = Counter()
    for f in feats:
        total.update(f)
    judged = total["polite"] + total["casual"]
    return {
        "messages": n,
        "chars_per_msg": total["chars"] / n,
        "sentences_per_msg": total["sentences"] / n,
        "emoji_per_msg": total["emoji"] / n,
        "humor_per_msg": (total["laugh"] + total["exclaim"]) / n,
        "question_share": total["questions"] / max(total["sentences"], 1),
        # 言い切る文のうち、です・ますの割合（言い切らない文は数えない）
        "polite_share": total["polite"] / judged if judged else None,
    }


def format_value(value: float | None, unit: str) -> str:
    """単位が空なら割合（%）、字は整数、そのほかは小数1桁。"""
    if value is None:
        return "－"
    if unit == "":
        return f"{value * 100:.0f}%"
    if unit == "字":
        return f"{value:.0f}{unit}"
    return f"{value:.1f}{unit}"


# ---------------------------------------------------------------- 1. 設定どおりか

# (質問, 見る値, 表の行の名前, 単位, {設定: (下限, 上限, 目安の文)})。上限 None は上限なし。
# 目安がない値は、設定ごとの並びだけを見る
CHECKS: tuple[tuple[str, str, str, str, dict[str, tuple[float, float | None, str]]], ...] = (
    (
        "message_length",
        "sentences_per_msg",
        "長さ（1回の発言の文の数）",
        "文",
        {"short": (1, 2, "1〜2文"), "medium": (2, 3, "2〜3文"), "long": (3, 5, "3〜5文")},
    ),
    ("message_length", "chars_per_msg", "長さ（1回の発言の文字数）", "字", {}),
    (
        "tone",
        "polite_share",
        "口調（言い切る文のうち、です・ますの割合）",
        "",
        {"polite": (0.8, 1.0, "80%以上"), "casual": (0.0, 0.2, "20%以下")},
    ),
    (
        "emoji",
        "emoji_per_msg",
        "絵文字（1回の発言の数）",
        "個",
        {
            "none": (0, 0, "0個"),
            "sometimes": (0.1, 0.6, "0.1〜0.6個"),
            "often": (0.5, None, "0.5個以上"),
        },
    ),
    ("humor", "humor_per_msg", "冗談（1回の発言の、笑い（笑・w）と感嘆符の数）", "個", {}),
)


@dataclass(frozen=True)
class AdherenceRow:
    question: str
    key: str  # 見た値（sentences_per_msg など。agent_style のキー）
    value: str
    title: str  # 何を数えたか（長さ（1回の発言の文の数） など）
    value_label: str  # 設定の選択肢（短め など）
    unit: str
    people: int
    speakers: int  # のべ（同じ人でも、会話が違えば別に数える）
    mean: float | None
    low: float | None
    high: float | None
    guide: str | None  # 目安（1〜2文 など）。目安がない値は None
    within: int  # 目安に入った数
    judged: int  # 値がある数（言い切る文がない AI の口調などは数えない）


def _within(value: float, low: float, high: float | None) -> bool:
    return value >= low and (high is None or value <= high)


def adherence(speakers: Sequence[Speaker]) -> list[AdherenceRow]:
    styles = [(s, agent_style(s.messages)) for s in speakers]
    rows: list[AdherenceRow] = []
    for question, key, title, unit, guides in CHECKS:
        for option in questions_by_id()[question]["options"]:
            value = option["value"]
            group = [(s, st) for s, st in styles if s.settings.get(question) == value]
            if not group:
                continue
            values = [v for _, st in group if (v := st[key]) is not None]
            guide = guides.get(value)
            rows.append(
                AdherenceRow(
                    question=question,
                    key=key,
                    value=value,
                    title=title,
                    value_label=option_label(question, value),
                    unit=unit,
                    people=len({s.person for s, _ in group}),
                    speakers=len(group),
                    mean=statistics.fmean(values) if values else None,
                    low=min(values) if values else None,
                    high=max(values) if values else None,
                    guide=guide[2] if guide else None,
                    within=sum(1 for v in values if _within(v, guide[0], guide[1])) if guide else 0,
                    judged=len(values),
                )
            )
    return rows


# ---------------------------------------------------------------- 2. 同じ会話の2人

# (質問, 見る値, 説明, 単位, 片方の設定, もう片方の設定, 片方が大きいはずか)
CONTRASTS = (
    ("tone", "polite_share", "口調", "", ("polite",), ("casual",), True),
    ("emoji", "emoji_per_msg", "絵文字", "個", ("none",), ("sometimes", "often"), False),
    ("message_length", "sentences_per_msg", "長さ", "文", ("short",), ("medium", "long"), False),
)


@dataclass(frozen=True)
class ContrastRow:
    question: str
    title: str  # 口調 など
    first_label: str  # 丁寧語 など
    second_label: str  # くだけた口調 など
    unit: str
    pairs: int  # 2人の設定がこの組み合わせだった会話の数
    first_mean: float | None
    second_mean: float | None
    expected: int  # 設定どおりの向きに違った会話の数


def contrasts(speakers: Sequence[Speaker]) -> list[ContrastRow]:
    by_conversation: dict[str, dict[str, Speaker]] = defaultdict(dict)
    for s in speakers:
        by_conversation[s.conversation][s.side] = s
    rows: list[ContrastRow] = []
    for question, key, title, unit, first, second, first_larger in CONTRASTS:
        pairs: list[tuple[float, float]] = []
        for conversation in by_conversation.values():
            if len(conversation) != 2:
                continue
            a, b = conversation["a"], conversation["b"]
            for x, y in ((a, b), (b, a)):
                if x.settings.get(question) in first and y.settings.get(question) in second:
                    vx, vy = agent_style(x.messages)[key], agent_style(y.messages)[key]
                    if vx is not None and vy is not None:
                        pairs.append((vx, vy))
        rows.append(
            ContrastRow(
                question=question,
                title=title,
                first_label="・".join(option_label(question, v) for v in first),
                second_label="・".join(option_label(question, v) for v in second),
                unit=unit,
                pairs=len(pairs),
                first_mean=statistics.fmean(p[0] for p in pairs) if pairs else None,
                second_mean=statistics.fmean(p[1] for p in pairs) if pairs else None,
                expected=sum(1 for vx, vy in pairs if (vx > vy if first_larger else vx < vy)),
            )
        )
    return rows


# ---------------------------------------------------------------- 3. 言い回しの重なり

_CLAUSE_BREAK = re.compile(r"[、。！？!?…‥\n♪〜～,.]+")


def clauses(text: str) -> set[str]:
    """読点・句点などで区切った、3〜15文字の言い回し。"""
    plain = _EMOJI.sub("", text).replace(_VARIATION_SELECTOR, "")
    return {c.strip(" 　") for c in _CLAUSE_BREAK.split(plain) if 3 <= len(c.strip(" 　")) <= 15}


@dataclass(frozen=True)
class CommonPhrases:
    people: int
    floor: int  # 「多くの人」とみなす人数（全体の4分の1以上、3人以上）
    phrases: list[tuple[str, int]]  # 言い回しと、使った人の数（多い順）
    message_share: float  # 発言のうち、多くの人が使う言い回しを1つ以上含む割合


def common_phrases(speakers: Sequence[Speaker]) -> CommonPhrases:
    """同じ人の言い回しは、会話が違っても1回と数える。"""
    used: dict[str, set[str]] = defaultdict(set)
    for s in speakers:
        for message in s.messages:
            for clause in clauses(message):
                used[clause].add(s.person)
    people = len({s.person for s in speakers})
    floor = max(3, -(-people // 4))
    phrases = sorted(
        ((c, len(p)) for c, p in used.items() if len(p) >= floor), key=lambda x: (-x[1], x[0])
    )
    common = {c for c, _ in phrases}
    messages = [m for s in speakers for m in s.messages]
    with_common = sum(1 for m in messages if clauses(m) & common)
    return CommonPhrases(
        people=people,
        floor=floor,
        phrases=phrases,
        message_share=with_common / len(messages) if messages else 0.0,
    )


# ---------------------------------------------------------------- 4. 自分の趣味を話したか

_INTEREST_EXTRA = {
    "outdoor": ("キャンプ", "登山", "ハイキング"),
    "sports_watching": ("スポーツ", "観戦", "試合", "野球", "サッカー"),
    "fitness": ("筋トレ", "ランニング", "ヨガ"),
    "travel": ("旅",),
    "gourmet": ("食べ歩き",),
    "cooking": ("自炊", "レシピ"),
    "music": ("曲",),
    "reading": ("小説", "図書館", "読ん"),
    "art": ("展覧会", "美術"),
    "photography": ("カメラ",),
    "anime_manga": ("マンガ",),
    "pets": ("犬", "猫"),
    "fashion": ("洋服", "コーデ"),
    "alcohol": ("飲み", "ビール", "ワイン", "日本酒"),
    "investing": ("株",),
}


def interest_words(value: str) -> tuple[str, ...]:
    """趣味の選択肢の言葉（「映画・ドラマ」なら映画とドラマ）と、言いかえの言葉。"""
    words = tuple(w for w in re.split(r"[・、]", option_label("interests", value)) if w)
    return (*words, *_INTEREST_EXTRA.get(value, ()))


@dataclass(frozen=True)
class OwnInterests:
    eligible: int  # 相手にない趣味がある AI（のべ）
    mentioned: int  # そのうち、1つ以上を話題にした数
    mean_share: float  # 話題にした趣味の割合の平均


def own_interests(speakers: Sequence[Speaker]) -> OwnInterests:
    eligible = mentioned = 0
    shares: list[float] = []
    for s in speakers:
        unique = set(s.settings.get("interests") or []) - set(
            s.partner_settings.get("interests") or []
        )
        if not unique:
            continue
        text = "".join(s.messages)
        hit = [v for v in unique if any(w in text for w in interest_words(v))]
        eligible += 1
        mentioned += bool(hit)
        shares.append(len(hit) / len(unique))
    return OwnInterests(eligible, mentioned, statistics.fmean(shares) if shares else 0.0)


# ---------------------------------------------------------------- 5. 人物像に足された性格の言葉

TRAIT_WORDS = (
    "穏やか",
    "誠実",
    "明る",
    "前向き",
    "優し",
    "思いやり",
    "素直",
    "真面目",
    "まじめ",
    "落ち着",
    "社交的",
    "好奇心",
    "温か",
    "自然体",
    "気さく",
    "柔軟",
    "堅実",
    "おおらか",
    "朗らか",
    "控えめ",
    "努力家",
    "几帳面",
    "マイペース",
    "しっかり者",
)


@dataclass(frozen=True)
class AddedTraits:
    written: int  # Claude が書いた人物像の数
    with_added: int  # 回答にない性格の言葉が入っていた数
    words: list[tuple[str, int]]  # 言葉と、入っていた人物像の数（多い順）


def added_traits(speakers: Sequence[Speaker]) -> AddedTraits:
    """同じ人物像（同じ人の同じ文章）は1回と数える。"""
    seen: set[tuple[str, str]] = set()
    written = with_added = 0
    words: Counter[str] = Counter()
    for s in speakers:
        if not s.persona_text or (s.person, s.persona_text) in seen:
            continue
        seen.add((s.person, s.persona_text))
        written += 1
        added = [w for w in TRAIT_WORDS if w in s.persona_text and w not in s.free_text]
        with_added += bool(added)
        words.update(added)
    return AddedTraits(written, with_added, words.most_common())


# ---------------------------------------------------------------- 6. 設定と大きくずれた AI

# (種類, 質問, 設定, 見る値, 単位, 比べ方, しきい値, 説明)。比べ方 ge は以上、gt はより大きい、
# le は以下、lt はより小さい
OUTLIER_RULES: tuple[tuple[str, str, tuple[str, ...], str, str, str, float, str], ...] = (
    (
        "casual_but_polite",
        "tone",
        ("casual",),
        "polite_share",
        "",
        "ge",
        0.5,
        "くだけた口調の設定なのに、です・ますが半分以上",
    ),
    (
        "polite_but_casual",
        "tone",
        ("polite",),
        "polite_share",
        "",
        "le",
        0.5,
        "丁寧語の設定なのに、くだけた話し方が半分以上",
    ),
    (
        "short_but_long",
        "message_length",
        ("short",),
        "sentences_per_msg",
        "文",
        "gt",
        3.0,
        "短めの設定なのに、1回の発言が3文より長い",
    ),
    (
        "long_but_short",
        "message_length",
        ("long",),
        "sentences_per_msg",
        "文",
        "lt",
        2.0,
        "長めの設定なのに、1回の発言が2文より短い",
    ),
    (
        "no_emoji_but_used",
        "emoji",
        ("none",),
        "emoji_per_msg",
        "個",
        "gt",
        0.0,
        "絵文字を使わない設定なのに使っている",
    ),
    (
        "emoji_often_but_rare",
        "emoji",
        ("often",),
        "emoji_per_msg",
        "個",
        "lt",
        0.2,
        "絵文字をよく使う設定なのに、ほとんど使っていない",
    ),
)
_COMPARE = {
    "ge": lambda value, threshold: value >= threshold,
    "gt": lambda value, threshold: value > threshold,
    "le": lambda value, threshold: value <= threshold,
    "lt": lambda value, threshold: value < threshold,
}


@dataclass(frozen=True)
class Outlier:
    kind: str
    label: str
    conversation: str
    side: str
    person: str
    value: float
    unit: str


def outliers(speakers: Sequence[Speaker]) -> list[Outlier]:
    """設定と大きくずれた AI。種類の順に、ずれの大きい順に並べる。"""
    found: list[Outlier] = []
    styles = [(s, agent_style(s.messages)) for s in speakers]
    for kind, question, settings, key, unit, compare, threshold, label in OUTLIER_RULES:
        group: list[Outlier] = []
        for s, st in styles:
            value = st[key]
            if s.settings.get(question) not in settings or value is None:
                continue
            if _COMPARE[compare](value, threshold):
                group.append(Outlier(kind, label, s.conversation, s.side, s.person, value, unit))
        # 大きいとずれ（ge・gt）なら大きい順、小さいとずれ（le・lt）なら小さい順
        group.sort(key=lambda o: -o.value if compare in ("ge", "gt") else o.value)
        found += group
    return found
