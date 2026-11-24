"""AI の話し方の数え方（style_metrics）の確認。評価セットと運営のモニタリングで同じものを使う。"""

from typing import Any

from sakini_worker import style_metrics as sm


def _speaker(**overrides: Any) -> sm.Speaker:
    values: dict[str, Any] = {
        "conversation": "c1",
        "side": "a",
        "person": "p1",
        "settings": {},
        "partner_settings": {},
        "messages": ("はじめまして。",),
        "persona_text": None,
        "free_text": "",
    }
    values.update(overrides)
    return sm.Speaker(**values)


def test_sentence_endings_separate_polite_and_casual_speech() -> None:
    assert sm.ending_of("そうなんですね！") == "polite"
    assert sm.ending_of("ぜひお話ししましょう😊") == "polite"
    assert sm.ending_of("映画が好きだよ〜") == "casual"
    assert sm.ending_of("楽しかった笑") == "casual"
    assert sm.ending_of("なるほど") == "other"


def test_sentences_keep_emoji_with_the_sentence_before() -> None:
    assert sm.sentences("はじめまして！ゆうたです。よろしく😊\nまたね") == [
        "はじめまして！",
        "ゆうたです。",
        "よろしく😊",
        "またね",
    ]
    assert sm.sentences("楽しかったです！😊") == ["楽しかったです！😊"]


def test_message_features_count_emoji_laughs_and_questions() -> None:
    features = sm.message_features("楽しかったです笑！😊 映画は好きですか？")
    assert features["emoji"] == 1
    assert features["laugh"] == 1
    assert features["exclaim"] == 1
    assert features["questions"] == 1
    assert features["polite"] == 2


def test_emoji_with_a_variation_selector_counts_once() -> None:
    assert sm.message_features("いいですね☀\U0000fe0f")["emoji"] == 1
    assert sm.clauses("こんにちは☀\U0000fe0f、よろしくです") == {"こんにちは", "よろしくです"}


def test_format_value_uses_the_unit() -> None:
    assert sm.format_value(0.456, "") == "46%"
    assert sm.format_value(131.4, "字") == "131字"
    assert sm.format_value(3.66, "文") == "3.7文"
    assert sm.format_value(None, "個") == "－"


def test_adherence_counts_people_once_and_checks_the_guide() -> None:
    short = {"message_length": "short", "tone": "casual"}
    rows = sm.adherence(
        [
            _speaker(person="p1", settings=short, messages=("映画が好きだよ。",)),
            _speaker(
                conversation="c2", person="p1", settings=short, messages=("そうだね。楽しい！",)
            ),
            _speaker(
                conversation="c3",
                person="p2",
                settings=short,
                messages=("はじめまして。会社員です。休日は映画を観ます。よろしくお願いします。",),
            ),
        ]
    )
    length = next(r for r in rows if r.key == "sentences_per_msg" and r.value == "short")
    assert (length.people, length.speakers, length.guide) == (2, 3, "1〜2文")
    assert (length.within, length.judged) == (2, 3)
    tone = next(r for r in rows if r.question == "tone" and r.value == "casual")
    assert tone.guide == "20%以下" and tone.within == 2 and tone.judged == 3


def test_contrasts_pair_the_two_sides_of_one_conversation() -> None:
    rows = sm.contrasts(
        [
            _speaker(side="a", person="p1", settings={"tone": "casual"}, messages=("いいね！",)),
            _speaker(
                side="b", person="p2", settings={"tone": "polite"}, messages=("いいですね。",)
            ),
            # 相手がいない会話は数えない
            _speaker(conversation="c2", person="p3", settings={"tone": "polite"}),
        ]
    )
    tone = next(r for r in rows if r.question == "tone")
    assert (tone.pairs, tone.expected) == (1, 1)
    assert tone.first_mean == 1.0 and tone.second_mean == 0.0


def test_common_phrases_need_a_quarter_of_the_people() -> None:
    greeting = ("はじめまして、よろしくお願いします。",)
    speakers = [_speaker(person=f"p{i}", messages=greeting) for i in range(3)]
    speakers.append(_speaker(person="p3", messages=("映画が好きです。",)))
    common = sm.common_phrases(speakers)
    assert common.floor == 3 and common.people == 4
    assert ("はじめまして", 3) in common.phrases
    assert common.message_share == 0.75


def test_own_interests_count_only_the_ones_the_partner_does_not_have() -> None:
    talked = _speaker(
        settings={"interests": ["movies", "travel"]},
        partner_settings={"interests": ["travel"]},
        messages=("最近は映画をよく観ます。",),
    )
    silent = _speaker(
        side="b",
        settings={"interests": ["reading"]},
        partner_settings={"interests": []},
        messages=("旅行が好きです。",),
    )
    shared_only = _speaker(
        settings={"interests": ["travel"]}, partner_settings={"interests": ["travel"]}
    )
    assert sm.own_interests([talked, silent, shared_only]) == sm.OwnInterests(2, 1, 0.5)


def test_added_traits_ignore_words_from_the_answers_and_count_a_persona_once() -> None:
    text = "ゆうたさんは穏やかで誠実な人です。"
    added = _speaker(persona_text=text, free_text="誠実です")
    again = _speaker(conversation="c2", persona_text=text, free_text="誠実です")
    plain = _speaker(person="p2", persona_text="あやねさんは市役所で働いています。")
    template = _speaker(person="p3")
    traits = sm.added_traits([added, again, plain, template])
    assert (traits.written, traits.with_added) == (2, 1)
    assert traits.words == [("穏やか", 1)]


def test_outliers_list_speakers_far_from_their_settings() -> None:
    found = sm.outliers(
        [
            _speaker(person="p1", settings={"tone": "casual"}, messages=("そうなんですね。",)),
            _speaker(person="p2", settings={"tone": "casual"}, messages=("そうなんだ！",)),
            _speaker(person="p3", settings={"emoji": "none"}, messages=("いいですね😊",)),
            _speaker(
                person="p4",
                settings={"message_length": "short"},
                messages=("はじめまして。会社員です。休日は映画を観ます。よろしくお願いします。",),
            ),
        ]
    )
    assert [(o.kind, o.person) for o in found] == [
        ("casual_but_polite", "p1"),
        ("short_but_long", "p4"),
        ("no_emoji_but_used", "p3"),
    ]
    assert found[0].value == 1.0 and found[0].label.startswith("くだけた口調")
