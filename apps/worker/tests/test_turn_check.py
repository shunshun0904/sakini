"""数晩の会話の発言の機械の確かめ（turn_check.py。設計判断 234）のテスト。

例の発言はテストのために作ったもので、本番や評価の会話の中身ではない。
"""

import pytest

from sakini_worker.engine.prompts import message_length_of, talk_length_note
from sakini_worker.engine.turn_check import (
    NOTICE_PHRASES,
    TOO_LONG_FACTOR,
    turn_problem,
    visible_chars,
)

MEDIUM = 100  # ふつうの長さの上限の字数

# 2026-12-21 の1件と同じ形（字数の書き込みの行と、Draft・Count・Revise の見出しの行）
WORK_LEFT = (
    "58字・2文なので60字以内に収める。\n"
    "Draft: 週末はよくカフェに行きます。おすすめのお店はありますか？\n"
    "Count: 30字、2文。\n"
    "Revise: 週末はカフェでのんびりしています。おすすめがあれば教えてください！"
)


@pytest.mark.parametrize(
    "text",
    [
        WORK_LEFT,
        "Draft: 週末は何をしていますか？",
        "draft：週末は何をしていますか？",
        "  Revise: 週末は何をしていますか？",
        "**Draft:** 週末は何をしていますか？",
        "- Count: 14字",
        "Step 1: 相手の話に返す",
        "Word count: 30",
        "週末は何をしていますか？\nFinal: 週末は何をしていますか？",
        "下書き：週末は何をしていますか？",
        "字数：58字",
        "修正版：週末は何をしていますか？",
        "【下書き】週末は何をしていますか？",
        "[Final] 週末は何をしていますか？",
    ],
)
def test_work_labels_at_the_head_of_a_line_are_found(text: str) -> None:
    assert turn_problem(text, MEDIUM) == "work_label"


@pytest.mark.parametrize(
    "text",
    [
        "（システムの知らせ：あなたの次の発言は2〜3文。）週末は何をしていますか？",
        "週末は何をしていますか？この知らせには触れないでおきます。",
        "話すことは1つにしぼると、週末の過ごし方が気になります。",
        "口調・絵文字・質問の多さは合わせますね。週末は何をしていますか？",
        "相手への質問は1日1回までなので、今日は自分の話をします。",
    ],
)
def test_notice_phrases_are_found(text: str) -> None:
    assert turn_problem(text, MEDIUM) == "notice_phrase"


def test_every_notice_phrase_is_in_the_notice_the_speaker_reads() -> None:
    # 知らせの文を変えたら、ここで探す言葉も合わせる（短めで希望を残した人が読む、talk-v8 と
    # talk-v9 の知らせ）
    length, chars = message_length_of({"message_length": "short"})
    note = talk_length_note(length, chars, one_topic=True, request_priority=True, question_limit=1)
    assert [phrase in note for phrase in NOTICE_PHRASES] == [True] * len(NOTICE_PHRASES)


@pytest.mark.parametrize(
    "text",
    [
        "週末は何をしていますか？60字以内でまとめました。",
        "週末は何をしていますか？（100文字以下）",
        "２文まででお返しします。週末は何をしていますか？",
        "週末は何をしていますか？（14字）",
        "週末は何をしていますか？（1文・14字）",
        "週末は何をしていますか？(約15字/1文)",
    ],
)
def test_length_notes_are_found(text: str) -> None:
    assert turn_problem(text, MEDIUM) == "limit_note"


@pytest.mark.parametrize(
    "text",
    [
        "3年前から料理教室に通っています。週末は何をしていますか？",
        "100円ショップで見つけた器がお気に入りです！",
        "名前は2文字なんです。呼びやすいって言われます。",
        "最後の一文まで読んで、思わず泣いてしまいました。",
        "駅から5分以内のところに住みたいなと思っています。",
        "（3文字の名前なんです）覚えやすいですよね。",
        "（笑）そうなんです、2人で行きました。",
        "Count Basie のジャズをよく聴きます。",
        "Final Fantasy が好きで、全部遊びました！",
        "10:30 に待ち合わせると、ちょうどいいですね。",
        "朝7時に起きて、8時に家を出ます。",
        "ドラマは第2話まで見ました。続きが気になります。",
        "理想の人物像って、話しているうちに変わりますよね。",
    ],
)
def test_ordinary_turns_pass(text: str) -> None:
    assert turn_problem(text, MEDIUM) is None


def test_too_long_is_three_times_the_speakers_own_limit() -> None:
    sentence = "週末は公園を散歩しています。"  # 14字
    assert TOO_LONG_FACTOR == 3
    # 空白と改行は数えない
    assert visible_chars("週末は 公園を\n散歩しています。") == 14
    at_limit = sentence * 21 + "あいうえお一"  # 300字
    assert visible_chars(at_limit) == 300
    assert turn_problem(at_limit, MEDIUM) is None
    assert turn_problem(at_limit + "。", MEDIUM) == "too_long"
    # 短め（60字）の人は 180字まで
    short_limit = message_length_of({"message_length": "short"})[1]
    assert turn_problem(sentence * 13, short_limit) == "too_long"  # 182字
    assert turn_problem(sentence * 12, short_limit) is None  # 168字


def test_the_first_problem_found_is_named() -> None:
    # 12/21 の1件の形は、長さより先に作業の見出しとして名前が付く
    assert turn_problem(WORK_LEFT * 20, MEDIUM) == "work_label"
