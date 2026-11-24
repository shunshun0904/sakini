"""AI の話し方の分析：本人の設定どおりに話しているか、どの AI も同じ話し方になっていないか。

  uv run python evals/conversation/style.py [--flow DIR] [--variant v3] [--split train]
      [--aggregate-only]

評価の記録（<variant>/traces/）の会話を、AI ごとに分けて数える
（Claude は呼ばないので、費用はかからない）。
  1. 話し方の設定どおりか：長さ（1回の発言の文の数）、口調（です・ますの割合）、絵文字、
     冗談（笑い・感嘆符の数）を、質問票の設定ごとに集計する
  2. 同じ会話の2人で、設定が違うときに話し方も違うか（相手に引きずられて同じにならないか）
  3. 多くの人の AI が、同じ言い回しを使っていないか
  4. 本人の回答が会話に出ているか（相手にはない自分の趣味を話題にしたか）
  5. 人物像の文章に、回答にない性格の言葉（穏やか、誠実 など）が足されていないか
数え方は文字の並びによる目安で、形態素解析は使わない。目安の範囲は、会話の指示の言葉
（「1〜2文」「絵文字はときどき」など）から、こちらで決めたもの。
確かめ用（test）は改善に使わないため、--aggregate-only で数字だけを出す
（言い回しや言葉の例は出さない）。
"""

from __future__ import annotations

import argparse
import json
import re
import statistics
from collections import Counter, defaultdict
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from cases import SIDES, SPLIT_LABELS, SPLITS, load_cases
from summarize import DEFAULT_FLOW, in_split, read_jsonl

from sakini_worker.engine.prompts import END_MARKER
from sakini_worker.persona.questions import option_label, questions_by_id

# ---------------------------------------------------------------- 会話の記録を読む

_SPEAKER_LABEL = re.compile(r"^[AB]（[^）]*）：")
_PERSONA_HEAD = re.compile(r"^([AB])：[^\n]*?さんの人物像（([^）]+)）")
FREE_TEXT = ("self_intro", "values_note", "dealbreakers_note", "avoid_topics")


@dataclass(frozen=True)
class AgentRun:
    """1回の会話での、片側の AI。"""

    case_id: str
    rep: int
    side: str
    split: str
    answers: dict[str, Any]
    partner_answers: dict[str, Any]
    messages: tuple[str, ...]
    persona_text: str | None  # Claude が書いた人物像（テンプレートのときは None）

    @property
    def person(self) -> str:
        """同じ人（ケースと側）を表す。回が違っても同じ人。"""
        return f"{self.case_id}:{self.side}"


def _clean(text: str) -> str:
    return _SPEAKER_LABEL.sub("", text.strip(), count=1).replace(END_MARKER, "").strip()


def load_agents(flow: Path, variant: str, split: str | None = None) -> list[AgentRun]:
    """会話が最後まで進んだ（または破棄された）回の、両側の AI を返す。"""
    vdir = flow / variant
    cases = {case.id: case for case in load_cases()}
    agents: list[AgentRun] = []
    for row in in_split(read_jsonl(vdir / "results.jsonl"), split):
        case = cases.get(row["prompt_id"])
        path = vdir / "traces" / f"{row['prompt_id']}_rep{row['rep']}.json"
        if case is None or row.get("outcome") == "failed" or not path.exists():
            continue
        messages: dict[str, list[str]] = {side: [] for side in SIDES}
        personas: dict[str, str | None] = {}
        for turn in json.loads(path.read_text("utf-8")):
            role, content = turn.get("role"), str(turn.get("content") or "")
            if role in ("user", "assistant"):
                if text := _clean(content):
                    messages["a" if role == "user" else "b"].append(text)
            elif role == "system" and (head := _PERSONA_HEAD.match(content)):
                body = content.split("\n\n", 1)[1] if "\n\n" in content else ""
                written_by_claude = (
                    head.group(2) == "claude" and "テンプレートの文章" not in content
                )
                personas[head.group(1).lower()] = body if written_by_claude else None
        for side in SIDES:
            other = "b" if side == "a" else "a"
            agents.append(
                AgentRun(
                    case_id=case.id,
                    rep=int(row["rep"]),
                    side=side,
                    split=case.split,
                    answers=case.person(side).answers,
                    partner_answers=case.person(other).answers,
                    messages=tuple(messages[side]),
                    persona_text=personas.get(side),
                )
            )
    return [agent for agent in agents if agent.messages]


# ---------------------------------------------------------------- 発言を数える

_EMOJI = re.compile("[\U0001f000-\U0001faff☀-➿⬀-⯿]")
_SENTENCE_BREAK = re.compile(r"(?<=[。！？!?♪])|\n")
_WORDY = re.compile(r"[ぁ-んァ-ヶ一-龠々A-Za-z0-9０-９]")
# 文の終わりを見る前に、末尾の記号・絵文字・笑いを外す
_TRAILING = re.compile("[\\s。、！？!?…‥〜～ー♪☆★・)）」』\U0001f000-\U0001faff☀-➿⬀-⯿️笑wｗ]+$")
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


def agent_style(messages: tuple[str, ...] | list[str]) -> dict[str, float | None]:
    """1人の AI の、1回の会話での話し方（発言あたりの平均など）。"""
    feats = [message_features(m) for m in messages]
    n = len(feats)
    if n == 0:
        return dict.fromkeys(
            ("chars_per_msg", "sentences_per_msg", "emoji_per_msg", "humor_per_msg"), 0.0
        ) | {"messages": 0, "question_share": 0.0, "polite_share": None}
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


# ---------------------------------------------------------------- 1. 設定どおりか

# (質問, 見る値, 表の行の名前, 単位, {設定: (下限, 上限)})。上限 None は上限なし。
# 目安がない値は、設定ごとの並びだけを見る
CHECKS: tuple[tuple[str, str, str, str, dict[str, tuple[float, float | None]]], ...] = (
    (
        "message_length",
        "sentences_per_msg",
        "長さ（1回の発言の文の数）",
        "文",
        {"short": (1, 2), "medium": (2, 3), "long": (3, 5)},
    ),
    ("message_length", "chars_per_msg", "長さ（1回の発言の文字数）", "字", {}),
    (
        "tone",
        "polite_share",
        "口調（言い切る文のうち、です・ますの割合）",
        "",
        {
            "polite": (0.8, 1.0),
            "casual": (0.0, 0.2),
        },
    ),
    (
        "emoji",
        "emoji_per_msg",
        "絵文字（1回の発言の数）",
        "個",
        {"none": (0, 0), "sometimes": (0.1, 0.6), "often": (0.5, None)},
    ),
    ("humor", "humor_per_msg", "冗談（1回の発言の、笑い（笑・w）と感嘆符の数）", "個", {}),
)
_GUIDE_TEXT = {
    "message_length": {"short": "1〜2文", "medium": "2〜3文", "long": "3〜5文"},
    "tone": {"polite": "80%以上", "casual": "20%以下"},
    "emoji": {"none": "0個", "sometimes": "0.1〜0.6個", "often": "0.5個以上"},
}


def _fmt(value: float | None, unit: str) -> str:
    if value is None:
        return "－"
    if unit == "":
        return f"{value * 100:.0f}%"
    if unit == "字":
        return f"{value:.0f}{unit}"
    return f"{value:.1f}{unit}"


def _within(value: float | None, bounds: tuple[float, float | None]) -> bool:
    low, high = bounds
    return value is not None and value >= low and (high is None or value <= high)


def adherence(agents: list[AgentRun]) -> list[str]:
    styles = [(agent, agent_style(agent.messages)) for agent in agents]
    lines = [
        "| 設定 | 人数 | のべ | 平均 | 範囲 | 目安 | 目安に入った割合 |",
        "| --- | --- | --- | --- | --- | --- | --- |",
    ]
    for question, key, title, unit, guides in CHECKS:
        options = [o["value"] for o in questions_by_id()[question]["options"]]
        for value in options:
            group = [(a, s) for a, s in styles if a.answers.get(question) == value]
            if not group:
                continue
            values = [s[key] for _, s in group if s[key] is not None]
            label = f"{title}：{option_label(question, value)}"
            people = len({a.person for a, _ in group})
            mean = statistics.fmean(values) if values else None
            spread = f"{_fmt(min(values), unit)}〜{_fmt(max(values), unit)}" if values else "－"
            if value in guides:
                hits = sum(1 for v in values if _within(v, guides[value]))
                share = (
                    f"{hits / len(values) * 100:.0f}%（{hits}/{len(values)}）" if values else "－"
                )
                guide = _GUIDE_TEXT[question][value]
            else:
                share, guide = "－", "－"
            lines.append(
                f"| {label} | {people}人 | {len(group)} | {_fmt(mean, unit)} | {spread} | "
                f"{guide} | {share} |"
            )
    return lines


# ---------------------------------------------------------------- 2. 同じ会話の2人

# (質問, 見る値, 説明, 単位, 片方の設定, もう片方の設定, 片方が大きいはずか)
CONTRASTS = (
    ("tone", "polite_share", "口調", "", ("polite",), ("casual",), True),
    ("emoji", "emoji_per_msg", "絵文字", "個", ("none",), ("sometimes", "often"), False),
    ("message_length", "sentences_per_msg", "長さ", "文", ("short",), ("medium", "long"), False),
)


def contrasts(agents: list[AgentRun]) -> list[str]:
    by_run: dict[tuple[str, int], dict[str, AgentRun]] = defaultdict(dict)
    for agent in agents:
        by_run[(agent.case_id, agent.rep)][agent.side] = agent
    lines = [
        "| 設定の違い | 会話の数 | 片方の平均 | もう片方の平均 | 設定どおりの向きに違った割合 |",
        "| --- | --- | --- | --- | --- |",
    ]
    for question, key, title, unit, first, second, first_larger in CONTRASTS:
        pairs = []
        for run in by_run.values():
            if len(run) != 2:
                continue
            a, b = run["a"], run["b"]
            for x, y in ((a, b), (b, a)):
                if x.answers.get(question) in first and y.answers.get(question) in second:
                    vx, vy = agent_style(x.messages)[key], agent_style(y.messages)[key]
                    if vx is not None and vy is not None:
                        pairs.append((vx, vy))
        names = (
            "・".join(option_label(question, v) for v in first),
            "・".join(option_label(question, v) for v in second),
        )
        if not pairs:
            lines.append(f"| {title}：{names[0]} と {names[1]} | 0 | － | － | － |")
            continue
        right = sum(1 for vx, vy in pairs if (vx > vy if first_larger else vx < vy))
        lines.append(
            f"| {title}：{names[0]} と {names[1]} | {len(pairs)} | "
            f"{names[0]} {_fmt(statistics.fmean(p[0] for p in pairs), unit)} | "
            f"{names[1]} {_fmt(statistics.fmean(p[1] for p in pairs), unit)} | "
            f"{right / len(pairs) * 100:.0f}%（{right}/{len(pairs)}） |"
        )
    return lines


# ---------------------------------------------------------------- 3. 言い回しの重なり

_CLAUSE_BREAK = re.compile(r"[、。！？!?…‥\n♪〜～,.]+")


def clauses(text: str) -> set[str]:
    """読点・句点などで区切った、3〜15文字の言い回し。"""
    plain = _EMOJI.sub("", text).replace("️", "")
    return {c.strip(" 　") for c in _CLAUSE_BREAK.split(plain) if 3 <= len(c.strip(" 　")) <= 15}


def common_phrases(agents: list[AgentRun]) -> tuple[list[tuple[str, int]], int, float]:
    """(多くの人が使う言い回しと人数, 全体の人数, それを含む発言の割合)。

    多くの人＝全体の4分の1以上（3人以上）。同じ人の言い回しは、回が違っても1回と数える。
    """
    used: dict[str, set[str]] = defaultdict(set)
    for agent in agents:
        for message in agent.messages:
            for clause in clauses(message):
                used[clause].add(agent.person)
    people = len({agent.person for agent in agents})
    floor = max(3, people / 4)
    common = sorted(
        ((c, len(p)) for c, p in used.items() if len(p) >= floor), key=lambda x: (-x[1], x[0])
    )
    common_set = {c for c, _ in common}
    messages = [m for agent in agents for m in agent.messages]
    with_common = sum(1 for m in messages if clauses(m) & common_set)
    return common, people, with_common / len(messages) if messages else 0.0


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


def own_interests(agents: list[AgentRun]) -> tuple[int, int, float]:
    """(相手にない趣味がある AI の数, そのうち1つ以上を話題にした数, 話題にした割合の平均)。"""
    eligible = mentioned = 0
    shares: list[float] = []
    for agent in agents:
        own = set(agent.answers.get("interests") or [])
        unique = own - set(agent.partner_answers.get("interests") or [])
        if not unique:
            continue
        text = "".join(agent.messages)
        hit = [v for v in unique if any(w in text for w in interest_words(v))]
        eligible += 1
        mentioned += bool(hit)
        shares.append(len(hit) / len(unique))
    return eligible, mentioned, statistics.fmean(shares) if shares else 0.0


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


def added_traits(agents: list[AgentRun]) -> tuple[int, int, Counter[str]]:
    """(Claude が書いた人物像の数, 回答にない性格の言葉が入った数, 言葉ごとの数)。"""
    written = with_added = 0
    words: Counter[str] = Counter()
    for agent in agents:
        if not agent.persona_text:
            continue
        written += 1
        answered = "".join(str(agent.answers.get(k) or "") for k in FREE_TEXT)
        added = [w for w in TRAIT_WORDS if w in agent.persona_text and w not in answered]
        with_added += bool(added)
        words.update(added)
    return written, with_added, words


# ---------------------------------------------------------------- まとめ


def render(flow: Path, variant: str, split: str | None = None, aggregate_only: bool = False) -> str:
    agents = load_agents(flow, variant, split)
    label = f"・{SPLIT_LABELS[split]}" if split else ""
    title = f"## AI の話し方（{variant}{label}）"
    if not agents:
        return f"{title}\n\n会話の記録がありません。\n"
    people = len({a.person for a in agents})
    lines = [
        title,
        "",
        f"{people}人の AI（のべ {len(agents)}。同じ人は、回が違っても人数では1人）。"
        "数え方は文字の並びによる目安で、目安の範囲はこちらで決めたもの。",
        "",
        "### 1. 話し方の設定どおりか",
        "",
        *adherence(agents),
        "",
        "### 2. 同じ会話で、設定が違う2人の話し方が違うか",
        "",
        *contrasts(agents),
        "",
    ]
    common, total_people, share = common_phrases(agents)
    lines += [
        "### 3. 多くの人の AI が使う言い回し",
        "",
        f"全体の4分の1以上（{max(3, total_people / 4):.0f}人以上）が使う言い回しは"
        f"{len(common)}種類。"
        f"発言のうち、それを1つ以上含む割合は {share * 100:.0f}%。",
        "",
    ]
    if not aggregate_only and common:
        lines += ["| 言い回し | 使った人 |", "| --- | --- |"]
        lines += [f"| {c} | {n}人（{n / total_people * 100:.0f}%） |" for c, n in common[:15]]
        lines.append("")
    eligible, mentioned, mean_share = own_interests(agents)
    lines += [
        "### 4. 相手にない自分の趣味を、会話で話題にしたか",
        "",
        (
            f"相手にない趣味がある AI のべ {eligible} のうち、1つ以上を話題にしたのは "
            f"{mentioned / eligible * 100:.0f}%（{mentioned}/{eligible}）。"
            f"話題にした趣味の割合は、平均 {mean_share * 100:.0f}%。"
            if eligible
            else "相手にない趣味がある AI はいません。"
        ),
        "",
    ]
    written, with_added, words = added_traits(agents)
    lines += [
        "### 5. 人物像の文章に、回答にない性格の言葉が足されていないか",
        "",
        (
            f"Claude が書いた人物像 {written} のうち、回答（自由記述）にない性格の言葉"
            f"（{len(TRAIT_WORDS)}語で数える）が入っていたのは "
            f"{with_added / written * 100:.0f}%（{with_added}/{written}）。"
            if written
            else "Claude が書いた人物像はありません（テンプレートの文章だけ）。"
        ),
        "",
    ]
    if not aggregate_only and words:
        lines += ["| 言葉 | 入っていた人物像 |", "| --- | --- |"]
        lines += [f"| {w} | {n} |" for w, n in words.most_common(10)]
        lines.append("")
    return "\n".join(lines).rstrip() + "\n"


def main() -> int:
    parser = argparse.ArgumentParser(description="AI の話し方（設定どおりか・似かよい）を数える")
    parser.add_argument("--flow", type=Path, default=DEFAULT_FLOW)
    parser.add_argument("--variant", default="baseline")
    parser.add_argument("--split", choices=SPLITS, help="train（改善用）か test（確かめ用）だけ")
    parser.add_argument(
        "--aggregate-only", action="store_true", help="数字だけ（言い回しや言葉の例を出さない）"
    )
    args = parser.parse_args()
    print(render(args.flow, args.variant, args.split, args.aggregate_only), end="")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
