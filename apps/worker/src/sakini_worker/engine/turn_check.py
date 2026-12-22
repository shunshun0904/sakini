"""数晩の会話（設計判断 197）の発言の機械の確かめ（設計判断 234）。

発言に、作業の跡（下書き・字数や文の数を数えた結果・直した跡）、知らせの言葉、話し方の長さの上限の
3倍を超える長さのどれかがあれば、本人に見せる形ではない。エンジンはその発言を捨てて、同じ求めで
1回だけ作り直す（claude.py の _speak_talk）。

本番の talk-v7 の最初の晩（2026-12-21 の1時のバッチ）で、短めの人の発言1件が 1,696字・40文になった。
中身は、字数と文の数と「字以内」を書いた1行と、行の頭の見出しが「Draft:」「Count:」「Revise:」の3行で、
指示の「発言を返す前に字数（と文の数）を数える」（talk-v6・talk-v7）を、考える所ではなく発言の本文で
したものと考えられる。

この確かめを本番の発言に当ててみると（12/21 の昼前に本番に残っていた分）、12/21 の晩の
252発言では上の1件だけが当たった。数える指示のない talk-v1〜v5 の 12/5〜12/20 の晩の
3,956発言では、作業の見出しと字数の書き込みは0件で、知らせの言葉が1件、上限の3倍を超える
長さが短めの人の23件（最長 252字）だった。

指示の言葉（「人物像にない事実」など）が発言に出る件は、オーナーの判断（数えて様子を見る。
2026-12-20）のとおり、ここでは作り直さない（「人物像」は「理想の人物像」のように会話にも出る）。
"""

from __future__ import annotations

import re

# 話し方の長さの上限（message_length_of の字数）の何倍を超えたら作り直すか
# （短め 60字→180字・ふつう 100字→300字・長め 160字→480字。talk-v7 の 12/21 の晩は、上の1件の
# ほかは、どの長さの人も上限の2倍以内だった）
TOO_LONG_FACTOR = 3

# 作業の見出しの言葉（12/21 の1件は Draft・Count・Revise）。日本語の会話の行の頭に、英語の言葉と
# コロンが続くことはまずないので、英語は作業の手順の言葉を広めに並べる。日本語は、会話の行の頭には
# 出ない作業の言葉だけにする
_LABEL_WORDS = (
    r"draft|count|revised?|revision|final|check|output|answer|notes?|plan"
    r"|step[ \t]*\d+|(?:word|char(?:acter)?)[ \t]*count|sentences?|length"
    r"|下書き|清書|字数|文字数|文の数|数え(?:る|た|ると)?|修正(?:版|後)?|最終(?:版|案)?"
)
# 行の頭の見出し：「Draft:」「draft：」「**Draft:**」「- Count:」「【下書き】」「[Final]」の形
_WORK_LABEL = re.compile(
    rf"^[ \t]*(?:[#>*\-][ \t#>*\-]*)?"
    rf"(?:(?:{_LABEL_WORDS})[ \t*]*[:：]|[【\[［][ \t]*(?:{_LABEL_WORDS})[ \t]*[】\]］])",
    re.IGNORECASE | re.MULTILINE,
)
# 字数・文の数の決まりの書き込み（「60字以内」「2文まで」）と、数えた結果だけの括弧書き
# （「（58字）」「（2文・45字）」「(約50字)」）。「最後の一文まで」「（3文字の名前）」のような
# 会話の言い方は拾わない
_COUNT = r"約?[ \t]*\d+[ \t]*(?:字|文字|文)"
_LIMIT_NOTE = re.compile(
    r"\d+[ \t]*(?:字|文字)[ \t]*(?:以内|以下|まで)"
    r"|\d+[ \t]*文[ \t]*(?:以内|以下|まで)"
    rf"|[（(][ \t]*{_COUNT}(?:[ \t]*[・、，,/／][ \t]*{_COUNT})*[ \t]*[）)]"
)
# 毎回の長さの知らせ（talk_length_note）と、日の切れ目の知らせ（talk_day_turn_note）の言葉。
# 最後の2つは、「私らしくない」の希望を残した人の知らせにだけある
# （talk-v8 と talk-v9。設計判断 258・259）
NOTICE_PHRASES = (
    "システムの知らせ",
    "知らせには触れない",
    "話すことは1つにしぼる",
    "口調・絵文字・質問の多さ",
    "相手への質問は1日",
)

_SPACE = re.compile(r"\s")


def visible_chars(text: str) -> int:
    """空白と改行を除いた字数（評価の style_metrics と、本番の確かめの SQL と同じ数え方）。"""
    return len(_SPACE.sub("", text))


def turn_problem(text: str, max_chars: int) -> str | None:
    """発言が本人に見せる形でなければ、その理由の短い名前を返す。見せてよければ None。

    max_chars は、話す人の話し方の長さの上限の字数（message_length_of）。理由はログと例外の文に
    そのまま入るので、発言の中身は入れない。

    - work_label：行の頭に作業の見出し（Draft:・Count:・下書き：・【下書き】など）がある
    - notice_phrase：知らせの言葉（システムの知らせ・知らせには触れない・
      話すことは1つにしぼる・口調・絵文字・質問の多さ・相手への質問は1日）がある
    - limit_note：字数や文の数の決まりの書き込み（60字以内・2文まで）か、数えた結果だけの
      括弧書き（（58字）・（2文・45字））がある
    - too_long：空白を除いた字数が、長さの上限の TOO_LONG_FACTOR 倍を超える
    """
    if _WORK_LABEL.search(text):
        return "work_label"
    if any(phrase in text for phrase in NOTICE_PHRASES):
        return "notice_phrase"
    if _LIMIT_NOTE.search(text):
        return "limit_note"
    if visible_chars(text) > TOO_LONG_FACTOR * max_chars:
        return "too_long"
    return None
