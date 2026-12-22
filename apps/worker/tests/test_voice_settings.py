"""「私らしくない」の希望の文から、口調・絵文字・質問の多さを読み取る（talk-v9。設計判断 259）。
例文はどれも、テストのために作ったもの。"""

import re
from itertools import combinations
from pathlib import Path

import pytest

from sakini_worker.engine.voice_settings import VoiceSettings, read_voice_requests


def read(*requests: str, emoji: str = "none", tone: str = "polite") -> VoiceSettings:
    return read_voice_requests({"tone": tone, "emoji": emoji, "requests": list(requests)})


@pytest.mark.parametrize(
    "text",
    [
        "もう少しくだけた感じで話してほしい",
        "です・ますより、もう少しくだけた話し方で話してほしい",
        "敬語じゃなくていい",
        "敬語はやめて",
        "敬語、使わないでほしい",
        "敬語を減らしてほしい",
        "敬語が堅い",
        "ですます調はいらない",
        "「です」「ます」は使わないで",
        "丁寧すぎる",
        "丁寧すぎない言い方がいい",
        "ていねいすぎて私っぽくない",
        "タメ口でいい",
        "ため口で話してほしい",
        "もっとフランクに",
        "カジュアルな感じで",
        "友達みたいに話してほしい",
        "堅苦しい",
        "ちょっと堅い",
        "よそよそしい感じがする",
        "かしこまらないでほしい",
        "敬語だと距離を感じる",
        "敬語はいりません",
        "丁寧語は使いません",
        "丁寧すぎて壁を感じる",
        "固すぎるのでもう少しやわらかく",
        "です・ますはやめて、普通に話してほしい",
        "くだけた感じでいいけど失礼にならないように",
        "敬語はちょっと",
    ],
)
def test_reads_casual(text: str) -> None:
    assert read(text).tone == "casual"


@pytest.mark.parametrize(
    "text",
    [
        "もう少していねいに、です・ますで話してほしい",
        "敬語で話してほしい",
        "敬語を使ってほしい",
        "もっと丁寧に",
        "丁寧な言葉づかいで",
        "タメ口はやめて",
        "タメ口は使わないでほしい",
        "くだけすぎ",
        "くだけた言い方は苦手です",
        "くだけた話し方より、敬語がいい",
        "なれなれしい",
        "ラフすぎるので敬語に",
        "タメ口は失礼なので敬語で",
        "いきなりタメ口はちょっと…",
        "くだけた口調はしません",
        "初対面でタメ口はありえない",
        "くだけた言い方をしてほしくない",
        "敬語を崩さないで",
        "敬語を忘れずに",
    ],
)
def test_reads_polite(text: str) -> None:
    assert read(text, tone="casual").tone == "polite"


@pytest.mark.parametrize(
    "text",
    [
        "",
        "もっと短く話してほしい",
        "関西弁で話してほしい",
        "グラフの話はしないで",
        "フランクフルトが好きと言ってほしい",
        "敬語がないと失礼に感じる",
        "くだけた感じが足りない",
        "くだけすぎない程度に話して",
        "丁寧だけどくだけた感じで",  # どちらとも読める
        "最初は敬語、慣れたらタメ口",
        "敬語とタメ口が混ざっている",
        "タメ口になるのは仲よくなってから",
        "お店の人みたいな敬語になっている",
        # 話し方ではなく、話す中身やほかのことの希望
        "聞くだけじゃなくて自分のことも話して",
        "歩くだけのデートが好き",
        "カジュアルな服が好きと言って",
        "カジュアルなお店が好き",
        "友達みたいな夫婦になりたいと言って",
        "友達のような関係がいい",
        "丁寧に暮らしていると伝えて",
        "ていねいな字を書く人が好き",
        "敬語が使えない人は苦手と伝えて",
        "フルマラソンを完走したことがあると話してほしい",
    ],
)
def test_leaves_the_tone_when_it_is_unclear(text: str) -> None:
    assert read(text).tone is None


@pytest.mark.parametrize(
    ("text", "from_none", "from_sometimes", "from_often"),
    [
        ("絵文字は使わないでほしい", "none", "none", "none"),
        ("絵文字はいらない", "none", "none", "none"),
        ("絵文字なしで", "none", "none", "none"),
        ("絵文字、やめて", "none", "none", "none"),
        ("絵文字はないほうがいい", "none", "none", "none"),
        ("絵文字もときどき使ってほしい", "sometimes", "sometimes", "sometimes"),
        ("たまに絵文字を入れて", "sometimes", "sometimes", "sometimes"),
        ("絵文字を減らして", "none", "none", "sometimes"),
        ("絵文字は控えめに", "none", "none", "sometimes"),
        ("絵文字が多すぎる", "none", "none", "sometimes"),
        ("あまり絵文字を使わないで", "none", "none", "sometimes"),
        ("毎回絵文字を付けないで", "none", "none", "sometimes"),
        ("もっと絵文字を使って", "sometimes", "often", "often"),
        ("絵文字を増やしてほしい", "sometimes", "often", "often"),
        ("絵文字を使ってほしい", "sometimes", "sometimes", "often"),
        ("質問を減らして絵文字を使って", "sometimes", "sometimes", "often"),
        ("絵文字は使いません", "none", "none", "none"),
        ("絵文字を使うのは好きじゃない", "none", "none", "none"),
        ("絵文字だらけで恥ずかしい", "none", "none", "sometimes"),
        ("たまには絵文字も", "sometimes", "sometimes", "sometimes"),
        ("もう少し絵文字があると私らしい", "sometimes", "sometimes", "sometimes"),
        ("絵文字たっぷりで", "sometimes", "often", "often"),
        ("絵文字がないと冷たく見える", None, None, None),
        ("ハートの絵文字は使わない", None, None, None),
        ("絵文字よりも顔文字が好き", None, None, None),
        ("絵を描くのが好きと言って", None, None, None),
    ],
)
def test_reads_the_emoji_level_from_the_setting(
    text: str, from_none: str | None, from_sometimes: str | None, from_often: str | None
) -> None:
    assert [read(text, emoji=level).emoji for level in ("none", "sometimes", "often")] == [
        from_none,
        from_sometimes,
        from_often,
    ]


@pytest.mark.parametrize(
    ("text", "fewer"),
    [
        ("質問ばかりせず、自分の話もしてほしい", True),
        ("質問が多い", True),
        ("質問しすぎ", True),
        ("質問を減らして", True),
        ("質問攻めにしないで", True),
        ("質問より自分の話をしてほしい", True),
        ("聞いてばかりいる", True),
        ("面接みたいに聞かないで", True),
        ("質問で終わらないで", True),
        ("質問が多くて尋問みたい", True),
        ("仕事の質問はしないで", False),
        ("質問に質問で返さない", False),
        ("相手への質問を増やして", False),
        ("もっと質問してほしい", False),
        ("質問が少ない", False),
        ("質問が多いほうがいい", False),
        ("質問にはちゃんと答えて", False),
        ("質問をやめないで", False),
        ("自分の話をしてほしい", False),
    ],
)
def test_reads_fewer_questions(text: str, fewer: bool) -> None:
    assert read(text).fewer_questions is fewer


def test_topics_in_one_request_do_not_mix() -> None:
    # 1つの希望に2つのことが入っていても、読点で分けて読む
    assert read("敬語はやめて、絵文字を使ってほしい") == VoiceSettings("casual", "sometimes")
    assert read("絵文字は使わず、もっと丁寧に", emoji="often") == VoiceSettings("polite", "none")
    assert read("くだけた感じで、質問は少なめに") == VoiceSettings("casual", None, True)


def test_the_newest_request_wins() -> None:
    # 希望は新しい順
    assert read("敬語で話してほしい", "もっとくだけて").tone == "polite"
    assert read("絵文字はいらない", "絵文字をもっと使って", emoji="often").emoji == "none"
    # 新しいものが読み取れなければ、前のものを使う
    assert read("関西弁がいい", "もっとくだけて").tone == "casual"


@pytest.mark.parametrize("value", [None, "敬語で", {}, []])
def test_a_broken_value_reads_nothing(value: object) -> None:
    settings = read_voice_requests({"requests": value})
    assert settings == VoiceSettings() and settings.topics == []
    assert read_voice_requests(None) == VoiceSettings()


def test_topics_name_what_was_read() -> None:
    assert read("敬語で", "絵文字なし", "質問が多い").topics == ["口調", "絵文字", "質問の多さ"]
    assert read("質問が多い").topics == ["質問の多さ"]


# ---------------------------------------------------------------- 選ぶだけのボタン（設計判断 260）

SHARED_SOURCE = Path(__file__).parents[3] / "packages/shared/src/voice-request.ts"
# 画面のボタンの文から読み取れるはずのもの（設定が、口調は反対・絵文字は「ときどき」のとき）
CHOICES = {
    "もっとくだけて話してほしい。": VoiceSettings(tone="casual"),
    "もっとていねいに話してほしい。": VoiceSettings(tone="polite"),
    "絵文字を減らしてほしい。": VoiceSettings(emoji="none"),
    "絵文字をもっと使ってほしい。": VoiceSettings(emoji="often"),
    "質問を減らしてほしい。": VoiceSettings(fewer_questions=True),
}


def test_choices_on_the_screen_are_always_read() -> None:
    # 画面の一覧（共有のコード）と同じ文を確かめている。足したり直したりしたら、ここも直す
    shown = re.findall(r'request: "([^"]+)"', SHARED_SOURCE.read_text(encoding="utf-8"))
    assert shown == list(CHOICES)
    for text, expected in CHOICES.items():
        assert read(text, emoji="sometimes") == expected
    # 絵文字は、いまの設定から1段ずつ変える
    assert read("絵文字を減らしてほしい。", emoji="often").emoji == "sometimes"
    assert read("絵文字をもっと使ってほしい。", emoji="none").emoji == "sometimes"


def test_choices_are_read_together_in_one_request() -> None:
    # 種類の違うものは、1つの欄に続けて入る。どの組でも、1つずつのときと同じに読み取る
    for size in (2, 3):
        for picked in combinations(CHOICES, size):
            each = [CHOICES[text] for text in picked]
            tones = [e.tone for e in each if e.tone]
            emojis = [e.emoji for e in each if e.emoji]
            if len(tones) > 1 or len(emojis) > 1:
                continue  # 画面では、同じ種類は1つしか選べない
            assert read("".join(picked), emoji="sometimes") == VoiceSettings(
                tone=tones[0] if tones else None,
                emoji=emojis[0] if emojis else None,
                fewer_questions=any(e.fewer_questions for e in each),
            )
