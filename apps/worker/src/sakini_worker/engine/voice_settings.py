"""「私らしくない」の希望の文から、口調・絵文字・質問の多さを読み取る（talk-v9。設計判断 259）。

本人が残す希望（設計判断 251）は、60字までの自由な文。talk-v8 は、設定の行を残したまま
「希望のほうに従う」と伝えた。評価 v44 では、10人のうち希望どおりに変わったのは4人だけで、
「ときどき」の絵文字は毎回になった。talk-v9 は、はっきり読み取れる希望なら、設定の行そのものを
差し替える。

- 読み取るのは決まった値だけ（口調の2つ・絵文字の3段階・質問を減らすか）。
  希望の文は、ここから指示に入らない
- 確かなときだけ読み取る。読みすぎると、本人の望まない口調に変わるため。読み取れないとき・
  反対の読み方が混じるとき・話す中身の希望（「〜が好きと言って」）では、何も変えない（設定のまま）。
  希望の文は、これまでどおり指示のかぎ括弧の中に入る
- 希望は新しい順に並んでいる（repository.get_voice_requests）。同じことを何度か頼んでいたら、
  新しいものを使う
"""

from __future__ import annotations

import re
import unicodedata
from collections.abc import Mapping
from dataclasses import dataclass
from typing import Any

EMOJI_LEVELS = ("none", "sometimes", "often")

# 否定とも肯定とも読める言い回し
# （「敬語がないと失礼」「くだけた感じが足りない」「質問をやめないで」）
_UNCLEAR = re.compile(
    r"ないと|なしだと|なくさな|やめな|減らさな|ないのは|足りな|物足り|が(?:少し|ちょっと)?(?:少な|な)い"
    r"|になって(?:い|る|しま)|になるのは"
)
# 話す中身の希望（「カジュアルな服が好きと言って」）。話し方の言葉があっても読み取らない
_CONTENT = re.compile(r"(?<!ちゃん)(?<!きちん)(?<!もっ)(?<!ずっ)と(?:言|伝え|答え|話し|話す)")

# ---------------------------------------------------------------- 口調
# 「聞くだけ」「短くだけ」の「くだけ」は拾わない
_CASUAL = re.compile(
    r"(?<![一-龥])くだけ(?=[たてすなる過感口め気])|砕け|タメ口|ため口|タメ語|フランク(?!フルト|リン)|カジュアル|(?<!グ)ラフ(?!ティ|レシア)"
    r"|友(?:達|だち)(?:みたい|のよう|っぽ|同士|感覚)"
)
_POLITE = re.compile(r"敬語|ですます|丁寧|ていねい|礼儀正し")
# 「カジュアルな服」「丁寧に暮らす」のように、話し方ではない言葉にかかるものは拾わない
_OTHER_NOUN = re.compile(
    r"^(?:みたい|っぽい|のよう)?な(?!話し?|言|感じ|口調|喋|しゃべ|文|表現|トーン|ノリ|雰囲気|ほう|方|く|し|り|の)"
)
_OTHER_VERB = re.compile(r"^に(?!話|言|し|お願|な|喋|しゃべ|返|伝え|書|$)")
# 言葉のあとに続くと、反対の意味になるもの
_NOT = (
    r"(?:じゃ|では|で|く|は)な[いくし]|じゃなく|使わ[なず]|しな[いく]|せず|い?らな[いく]|要らな"
    r"|な[くし](?:て|に|で|し)?|無し|不要|やめ|止め|減ら|控え|少なめ|少なく|抜き|禁止|NG|嫌|いや|苦手"
    r"|違和感|気にな|不自然|ばかり|ばっかり|ません|ありえな|(?:は|が)?ちょっと$"
)
_POLITE_NOT = re.compile(rf"{_NOT}|より|すぎ|過ぎ|堅|硬|固い|距離|よそよそ|冷た")
_CASUAL_NOT = re.compile(rf"{_NOT}|より|すぎ|過ぎ|失礼(?!にならな|のな|でな)|抑え")
_TOO_MUCH_NOT = re.compile(r"(?:すぎ|過ぎ)な")
# それだけで、どちらにしてほしいかが分かる不満
_STIFF = re.compile(
    r"(?:堅|硬|固)(?:苦し|くるし|すぎ|過ぎ|くな|い(?:$|[とのがかでしよ]))|かたくるし|かたすぎ"
    r"|よそよそし|他人行儀|他人みたい|かしこま"
)
_TOO_FAMILIAR = re.compile(r"なれなれし|馴れ馴れし")

# ---------------------------------------------------------------- 絵文字
_EMOJI_WORD = re.compile(r"絵文字|えもじ|顔文字")
_EMOJI_NOT = re.compile(
    r"使わ[なず]|(?:付け|つけ|入れ)(?:な[いく]|ず)|い?らな[いく]|要らな|不要|な[くし](?:て|に|で)?(?!す)"
    r"|無し|ないほう|ない方|やめ|止め|禁止|NG|嫌|いや|苦手|抜き|外し|消し|ません|じゃな[いく]"
)
_EMOJI_LESS = re.compile(
    r"減ら|少な[めく]|控え|多すぎ|多い|多用|すぎ|過ぎ|ばかり|ばっかり|うるさ|だらけ"
)
_NOT_SO_MUCH = re.compile(r"あまり|あんまり|そんなに|毎回|いつも|ばかり|ばっかり")
_EMOJI_SOME = re.compile(r"ときどき|時々|たまに|少し|ちょっと|ほどほど|適度")
_EMOJI_MORE = re.compile(r"もっと|たくさん|いっぱい|たっぷり|多め|多く|増や|よく使|毎回|いつも")
_EMOJI_USE = re.compile(
    r"使って|使う|使い|使お|ほし|欲し|(?:付け|つけ|入れ)て|あり|ある|OK|好き|足し|^も$"
)

# ---------------------------------------------------------------- 質問
_FEWER_QUESTIONS = re.compile(
    r"質問.*?(?:ばかり|ばっかり|減ら|少なめ|少なく(?!て)|控え|多すぎ|多い(?!ほう|方)|多くて|しすぎ|し過ぎ|攻め|続)"
    # 「仕事の質問はしないで」のように、決まった質問だけのものは拾わない
    r"|(?<!の)質問.*?(?:やめ|しな[いく]|せず|い?らな[いく]|なし|じゃなく|ではなく|より|で終わら)"
    r"|(?:聞|き)いてばかり|(?:聞|訊)きすぎ|尋問|面接みたい|面接のよう|インタビューみたい"
)


@dataclass(frozen=True)
class VoiceSettings:
    """希望から読み取った話し方。読み取れなかったものは None（質問は False）＝設定のまま。"""

    tone: str | None = None  # polite か casual
    emoji: str | None = None  # none・sometimes・often
    fewer_questions: bool = False

    @property
    def topics(self) -> list[str]:
        """読み取ったものの名前（指示の文に入れる）。"""
        return [
            name
            for name, found in (
                ("口調", self.tone is not None),
                ("絵文字", self.emoji is not None),
                ("質問の多さ", self.fewer_questions),
            )
            if found
        ]


def _clauses(request: str) -> list[str]:
    """希望の文を、読点と句点で切る。「絵文字、使わないで」のように言葉だけで切れたら、次とつなぐ。"""
    text = re.sub(r"\s", "", unicodedata.normalize("NFKC", request))
    # 「です・ます」の中黒や読点では切らない
    text = re.sub(r"「?です」?[・/、,]?「?ます」?(?:調|体)?", "ですます", text)
    parts = [part for part in re.split(r"[、。,.!?！？]|けれど|けど|ので", text) if part]
    joined: list[str] = []
    for part in parts:
        if joined and re.fullmatch(
            r".{0,6}(?:絵文字|顔文字|敬語|ですます|質問)[はもをが]?", joined[-1]
        ):
            joined[-1] += part
        else:
            joined.append(part)
    return joined


def _tone_of(clause: str) -> set[str]:
    votes: set[str] = set()
    if _STIFF.search(clause):
        return {"casual"}
    if _TOO_FAMILIAR.search(clause):
        votes.add("polite")
    for words, negated, meant, opposite in (
        (_POLITE, _POLITE_NOT, "polite", "casual"),
        (_CASUAL, _CASUAL_NOT, "casual", "polite"),
    ):
        for found in words.finditer(clause):
            rest = clause[found.end() :]
            if _OTHER_NOUN.search(rest) or _OTHER_VERB.search(rest):
                continue
            if _TOO_MUCH_NOT.search(rest):
                # 「丁寧すぎない」はくだけた側。「くだけすぎない」は、どちらとも言えない
                votes |= {"casual"} if meant == "polite" else {"polite", "casual"}
            else:
                votes.add(opposite if negated.search(rest) else meant)
    return votes


def _emoji_of(clause: str, current: str) -> str | None:
    word = _EMOJI_WORD.search(clause)
    if word is None:
        return None
    rest = clause[word.end() :]
    # 「ハートの絵文字は使わない」（決まった絵文字だけ）・「絵文字より顔文字」は、多さの希望ではない
    if clause[: word.start()].endswith("の") or rest.startswith("より"):
        return None
    level = EMOJI_LEVELS.index(current) if current in EMOJI_LEVELS else 0
    down, up = EMOJI_LEVELS[max(level - 1, 0)], EMOJI_LEVELS[min(level + 1, 2)]
    if _EMOJI_NOT.search(rest):
        return down if _NOT_SO_MUCH.search(clause) else "none"
    if _EMOJI_LESS.search(rest):
        return down
    if _EMOJI_SOME.search(clause) and _EMOJI_USE.search(rest):
        return "sometimes"
    if _EMOJI_MORE.search(clause):
        return up
    if _EMOJI_USE.search(rest):
        return current if level > 0 else "sometimes"
    return None


def read_voice_requests(style: Mapping[str, Any] | None) -> VoiceSettings:
    """話し方（style）の希望（requests）から、差し替える設定を読み取る。希望がなければ空。"""
    requests = (style or {}).get("requests")
    if not isinstance(requests, list):
        return VoiceSettings()
    current = str((style or {}).get("emoji", "none"))
    tone: str | None = None
    emoji: str | None = None
    fewer_questions = False
    for request in requests:
        if _CONTENT.search(str(request)):
            continue
        clauses = [c for c in _clauses(str(request)) if not _UNCLEAR.search(c)]
        votes = set().union(*(_tone_of(c) for c in clauses))
        if tone is None and len(votes) == 1:
            tone = votes.pop()
        if emoji is None:
            levels = {level for c in clauses if (level := _emoji_of(c, current)) is not None}
            emoji = levels.pop() if len(levels) == 1 else None
        fewer_questions = fewer_questions or any(_FEWER_QUESTIONS.search(c) for c in clauses)
    return VoiceSettings(tone=tone, emoji=emoji, fewer_questions=fewer_questions)
