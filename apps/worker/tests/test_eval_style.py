"""AI の話し方の分析（evals/conversation/style.py）の、記録の読み込みと表の確認。

数え方そのものは tests/test_style_metrics.py で確かめる。
"""

import json
import sys
from pathlib import Path
from typing import Any

import pytest

EVALS = Path(__file__).resolve().parents[1] / "evals"
sys.path[:0] = [str(EVALS / "conversation"), str(EVALS)]

import cases as eval_cases  # noqa: E402
import run as eval_run  # noqa: E402
import style as eval_style  # noqa: E402
import summarize as eval_summarize  # noqa: E402

from sakini_worker.engine.prompts import talk_length_note  # noqa: E402

CASES = eval_cases.load_cases()
# 話し手の長さの設定が違う組（A は短め・B は長め）
SHORT_LONG = next(
    c
    for c in CASES
    if c.split == "train"
    and c.a.answers.get("message_length") == "short"
    and c.b.answers.get("message_length") == "long"
)


def _write_run(
    flow: Path, variant: str, case: eval_cases.Case, messages: dict[str, list[str]]
) -> None:
    vdir = flow / variant
    (vdir / "traces").mkdir(parents=True, exist_ok=True)
    row = {"prompt_id": case.id, "rep": 0, "split": case.split, "outcome": "completed"}
    with (vdir / "results.jsonl").open("a", encoding="utf-8") as f:
        f.write(json.dumps(row, ensure_ascii=False) + "\n")
    trace: list[dict[str, str]] = [{"role": "system", "content": f"評価ケース {case.id}"}]
    for side in eval_cases.SIDES:
        name = case.person(side).display_name
        head = f"{side.upper()}：{name}さんの人物像（claude）"
        trace.append({"role": "system", "content": f"{head}\n\n{name}さんは穏やかな人です。"})
    for turn, (a, b) in enumerate(zip(messages["a"], messages["b"], strict=True)):
        for side, text in (("a", a), ("b", b)):
            label = f"{side.upper()}（{case.person(side).display_name}さんのAI）"
            role = "user" if side == "a" else "assistant"
            suffix = (
                f" {eval_style.END_MARKER}"
                if side == "b" and turn == len(messages["a"]) - 1
                else ""
            )
            trace.append({"role": role, "content": f"{label}：{text}{suffix}"})
    (vdir / "traces" / f"{case.id}_rep0.json").write_text(
        json.dumps(trace, ensure_ascii=False), "utf-8"
    )


def test_report_compares_two_speakers_with_different_settings(tmp_path: Path) -> None:
    case = next(
        c
        for c in CASES
        if c.split == "train"
        and c.a.answers.get("tone") == "casual"
        and c.b.answers.get("tone") == "polite"
    )
    _write_run(
        tmp_path,
        "v9",
        case,
        {
            "a": ["はじめまして！映画とか好きだよ😊", "そうなんだ、いいね！", "また話そうね"],
            "b": [
                "はじめまして。よろしくお願いします。",
                "映画がお好きなんですね。",
                "ぜひまたお話ししましょう。",
            ],
        },
    )
    # 言い回しの重なりは3人以上で数えるので、同じ口調どうしの組も足す
    other = next(
        c
        for c in CASES
        if c.split == "train"
        and c.id != case.id
        and c.a.answers.get("tone") == c.b.answers.get("tone")
    )
    greeting = ["はじめまして。よろしくお願いします。"]
    _write_run(tmp_path, "v9", other, {"a": greeting, "b": greeting})
    agents = [a for a in eval_style.load_agents(tmp_path, "v9", "train") if a.case_id == case.id]
    assert [a.side for a in agents] == ["a", "b"]
    assert all(eval_style.END_MARKER not in m for a in agents for m in a.messages)
    styles = {a.side: eval_style.agent_style(a.messages) for a in agents}
    assert styles["a"]["polite_share"] == 0.0 and styles["b"]["polite_share"] == 1.0

    text = eval_style.render(tmp_path, "v9", "train")
    assert (
        "| 口調：丁寧語 と くだけた口調 | 1 | 丁寧語 100% | くだけた口調 0% | 100%（1/1） |" in text
    )
    assert "| 言い回し | 使った人 |" in text and "はじめまして" in text
    assert "| 言葉 | 入っていた人物像 |" in text

    # 確かめ用と同じ出し方：数字だけで、言い回しや言葉の例は出さない
    hidden = eval_style.render(tmp_path, "v9", "train", aggregate_only=True)
    assert "| 言い回し |" not in hidden and "| 言葉 |" not in hidden
    assert "### 3. 多くの人の AI が使う言い回し" in hidden


def test_failed_runs_and_template_personas_are_left_out(tmp_path: Path) -> None:
    case = next(c for c in CASES if c.split == "train")
    _write_run(tmp_path, "v9", case, {"a": ["こんにちは"], "b": ["こんにちは"]})
    trace_path = tmp_path / "v9" / "traces" / f"{case.id}_rep0.json"
    trace = json.loads(trace_path.read_text("utf-8"))
    trace[1]["content"] = trace[1]["content"].replace("（claude）", "（template）")
    trace_path.write_text(json.dumps(trace, ensure_ascii=False), "utf-8")
    agents = {a.side: a for a in eval_style.load_agents(tmp_path, "v9")}
    assert agents["a"].persona_text is None and agents["b"].persona_text

    row = {"prompt_id": case.id, "rep": 0, "split": case.split, "outcome": "failed"}
    (tmp_path / "v9" / "results.jsonl").write_text(json.dumps(row) + "\n", "utf-8")
    assert eval_style.load_agents(tmp_path, "v9") == []
    assert "会話の記録がありません" in eval_style.render(tmp_path, "v9")


def test_agent_run_becomes_a_speaker_with_its_free_text() -> None:
    case = next(c for c in CASES if c.split == "train")
    run = eval_style.AgentRun(
        case_id=case.id,
        rep=2,
        side="b",
        split=case.split,
        answers={"self_intro": "穏やかです", "values_note": "誠実でいたい", "tone": "polite"},
        partner_answers={"tone": "casual"},
        messages=("はじめまして。",),
        persona_text="穏やかな人です。",
    )
    speaker = run.speaker()
    assert (speaker.conversation, speaker.person) == (f"{case.id}:2", f"{case.id}:b")
    assert speaker.settings["tone"] == "polite" and speaker.partner_settings["tone"] == "casual"
    assert "穏やかです" in speaker.free_text and "誠実でいたい" in speaker.free_text


# ---------------------------------------------------------------- 設定の字数を超えた発言


def _write_night_run(
    flow: Path,
    variant: str,
    case: eval_cases.Case,
    nights: list[list[str]],
    turns_per_day: int,
    extra: dict[str, Any] | None = None,
) -> None:
    """数晩の会話の記録（run.py の _night_turns と同じ形：晩の見出し・発言・安全の確かめ）。
    extra は結果の行に足すもの（作り話の採点 fact_check や status）。"""
    vdir = flow / variant
    (vdir / "traces").mkdir(parents=True, exist_ok=True)
    row = {
        "prompt_id": case.id,
        "rep": 0,
        "split": case.split,
        "outcome": "completed",
        "meta": {"talk": "nights", "turns_per_day": turns_per_day},
        **(extra or {}),
    }
    with (vdir / "results.jsonl").open("a", encoding="utf-8") as f:
        f.write(json.dumps(row, ensure_ascii=False) + "\n")
    trace: list[dict[str, str]] = [{"role": "system", "content": f"評価ケース {case.id}"}]
    turn = 0
    for day, messages in enumerate(nights, start=1):
        heading = f"── {day}晩目（見せた）──"
        trace.append({"role": "system", "name": eval_style.NIGHT_MARK, "content": heading})
        for text in messages:
            side = "a" if turn % 2 == 0 else "b"
            label = f"{side.upper()}（{case.person(side).display_name}さんのAI）"
            role = "user" if side == "a" else "assistant"
            trace.append({"role": role, "content": f"{label}：{text}"})
            turn += 1
        trace.append({"role": "tool_call", "name": "安全の確かめ", "content": "指示と入力"})
        trace.append({"role": "tool_result", "name": "安全の確かめ", "content": "{}"})
    (vdir / "traces" / f"{case.id}_rep0.json").write_text(
        json.dumps(trace, ensure_ascii=False), "utf-8"
    )


# 1晩4発言で3晩目の途中で止まった会話（A は短め60字・B は長め160字）
NIGHTS = [
    ["あ" * 61, "い" * 100, "う" * 50, "え" * 199 + eval_style.END_MARKER],
    ["お" * 80, "か " * 30, "き" * 60, "く" * 170],
    ["け" * 10],
]


def test_night_mark_matches_the_trace_of_the_runner() -> None:
    assert eval_style.NIGHT_MARK == eval_run.NIGHT_MARK


@pytest.mark.parametrize(
    ("length", "chars", "over", "far_over"),
    [
        ("short", 60, False, False),
        ("short", 61, True, False),
        ("short", 72, True, False),
        ("short", 73, True, True),
        ("medium", 100, False, False),
        ("medium", 121, True, True),
        ("long", 192, True, False),
    ],
)
def test_utterance_is_over_the_limit_of_its_setting(
    length: str, chars: int, over: bool, far_over: bool
) -> None:
    utterance = eval_style.Utterance(length=length, chars=chars)
    assert (utterance.over, utterance.far_over) == (over, far_over)


def test_utterances_carry_the_setting_and_the_night_of_the_speaker(tmp_path: Path) -> None:
    _write_night_run(tmp_path, "v39", SHORT_LONG, NIGHTS, turns_per_day=4)
    U = eval_style.Utterance
    # 空白と終わりの印は数えない。その晩の最後は4番目の発言で、途中で止まった晩にはない
    assert eval_style.load_utterances(tmp_path, "v39", "train") == [
        U("short", 61, 1),
        U("long", 100, 1),
        U("short", 50, 1),
        U("long", 199, 1, last_of_night=True),
        U("short", 80, 2),
        U("long", 30, 2),
        U("short", 60, 2),
        U("long", 170, 2, last_of_night=True),
        U("short", 10, 3),
    ]
    assert eval_style.load_utterances(tmp_path, "v39", "test") == []


def test_length_rows_count_by_setting_night_and_the_last_of_the_night(tmp_path: Path) -> None:
    _write_night_run(tmp_path, "v39", SHORT_LONG, NIGHTS, turns_per_day=4)
    rows = eval_style.length_rows(eval_style.load_utterances(tmp_path, "v39"))
    assert [(r.label, r.messages, r.over, r.far_over) for r in rows] == [
        ("短め（1〜2文・60字）", 5, 2, 1),
        ("長め（3〜5文・160字）", 4, 2, 1),
        ("全体", 9, 4, 2),
        ("1晩目", 4, 2, 1),
        ("2晩目", 4, 2, 1),
        ("3晩目", 1, 0, 0),
        ("その晩の最後の発言", 2, 2, 1),
    ]
    assert rows[0].mean_chars == pytest.approx(261 / 5)


def test_length_rows_of_a_talk_in_one_go_have_no_nights(tmp_path: Path) -> None:
    case = next(
        c
        for c in CASES
        if c.split == "train"
        and c.a.answers.get("message_length") == "medium"
        and c.b.answers.get("message_length") == "medium"
    )
    _write_run(tmp_path, "v9", case, {"a": ["あ" * 101], "b": ["い" * 99]})
    utterances = eval_style.load_utterances(tmp_path, "v9")
    assert [(u.length, u.chars, u.night, u.last_of_night) for u in utterances] == [
        ("medium", 101, None, False),
        ("medium", 99, None, False),
    ]
    rows = eval_style.length_rows(utterances)
    assert [r.label for r in rows] == ["ふつう（2〜3文・100字）", "全体"]


def test_report_shows_the_share_over_the_limit_and_the_compared_variant(tmp_path: Path) -> None:
    _write_night_run(tmp_path, "v39", SHORT_LONG, NIGHTS, turns_per_day=4)
    _write_night_run(tmp_path, "v37", SHORT_LONG, NIGHTS[:1], turns_per_day=4)
    text = eval_style.render(tmp_path, "v39", "train")
    assert "### 6. 設定の字数を超えた発言" in text
    assert "| 区分 | 発言 | 平均 | 超えた割合 | 2割より多く超えた割合 |" in text
    assert "| 短め（1〜2文・60字） | 5 | 52字 | 40%（2/5） | 20%（1/5） |" in text
    assert "| その晩の最後の発言 | 2 | 184字 | 100%（2/2） | 50%（1/2） |" in text
    assert "比べる版" not in text

    compared = eval_style.render(tmp_path, "v39", "train", aggregate_only=True, compare="v37")
    assert "。比べる版は v37。" in compared
    assert (
        "| 区分 | 発言 | 平均 | 超えた割合 | 2割より多く超えた割合 | 比べる版の発言 | "
        "比べる版の平均 | 比べる版の超えた割合 | 比べる版の2割より多く超えた割合 |"
    ) in compared
    assert "| --- |" + " --- |" * 8 in compared
    # 比べる版は1晩目だけ：2晩目からは比べる数がない
    assert (
        "| 1晩目 | 4 | 102字 | 50%（2/4） | 25%（1/4） | 4 | 102字 | 50%（2/4） | 25%（1/4） |"
        in (compared)
    )
    assert "| 3晩目 | 1 | 10字 | 0%（0/1） | 0%（0/1） | － | － | － | － |" in compared


# ---------------------------------------------------------------- 設定の文の数を超えた発言

# 1晩2発言の2晩（A は短め・2文まで、B は長め・5文まで）。B の1晩目は、知らせの言葉を書いて
# しまった発言。A の2晩目の絵文字だけの切れ端は、前の文につなげる（1文）
SENTENCE_NIGHTS = [
    [
        "そうなんですね。私も好きです。週末は何をしていますか？",
        "いいですね。この知らせには触れないでおきます。",
    ],
    ["楽しみです！😊", "一。二。三。四。五。六。"],
]


def test_sentence_limit_is_the_upper_end_of_the_length_guide() -> None:
    assert [eval_style.sentence_limit_of(key) for key in eval_style.LENGTH_KEYS] == [2, 3, 5]
    # 知らない値は、会話の指示と同じくふつう
    assert eval_style.sentence_limit_of("huge") == 3
    assert eval_style.Utterance(length="short", chars=40, sentences=3).over_sentences
    assert not eval_style.Utterance(length="long", chars=40, sentences=5).over_sentences


def test_notice_words_are_the_words_of_the_length_note() -> None:
    # 長さの知らせ（talk-v6 から。talk-v7 の短めの人は「話すことは1つにしぼる。」、talk-v8 の希望を
    # 残した人は「口調・絵文字・質問の多さは…」、talk-v9 は「相手への質問は1日…」も入る）の言葉
    note = talk_length_note("1〜2文", 60, one_topic=True, request_priority=True, question_limit=1)
    assert all(word in note for word in eval_style.NOTICE_WORDS)


def test_utterances_carry_the_sentences_and_the_notice_words(tmp_path: Path) -> None:
    _write_night_run(tmp_path, "v40", SHORT_LONG, SENTENCE_NIGHTS, turns_per_day=2)
    utterances = eval_style.load_utterances(tmp_path, "v40")
    assert [(u.length, u.sentences, u.over_sentences, u.notice) for u in utterances] == [
        ("short", 3, True, False),
        ("long", 2, False, True),
        ("short", 1, False, False),
        ("long", 6, True, False),
    ]
    rows = eval_style.length_rows(utterances)
    assert [(r.label, r.messages, r.mean_sentences, r.over_sentences) for r in rows] == [
        ("短め（1〜2文・60字）", 2, 2.0, 1),
        ("長め（3〜5文・160字）", 2, 4.0, 1),
        ("全体", 4, 3.0, 2),
        ("1晩目", 2, 2.5, 1),
        ("2晩目", 2, 3.5, 1),
        ("その晩の最後の発言", 2, 4.0, 1),
    ]


def test_report_shows_the_share_over_the_sentences_and_the_notice_words(tmp_path: Path) -> None:
    _write_night_run(tmp_path, "v40", SHORT_LONG, SENTENCE_NIGHTS, turns_per_day=2)
    _write_night_run(tmp_path, "v39", SHORT_LONG, SENTENCE_NIGHTS[:1], turns_per_day=2)
    text = eval_style.render(tmp_path, "v40", "train")
    lines = text.splitlines()
    assert "### 7. 設定の文の数を超えた発言" in lines
    assert "| 区分 | 発言 | 平均 | 超えた割合 |" in lines
    assert "| --- | --- | --- | --- |" in lines
    assert "| 短め（1〜2文・60字） | 2 | 2.0文 | 50%（1/2） |" in lines
    assert "| 長め（3〜5文・160字） | 2 | 4.0文 | 50%（1/2） |" in lines
    assert "| その晩の最後の発言 | 2 | 4.0文 | 50%（1/2） |" in lines
    assert "### 8. 長さの知らせの言葉が発言に出たか" in lines
    assert "が入っていたのは 25%（1/4）。" in text
    assert "比べる版" not in text

    compared = eval_style.render(tmp_path, "v40", "train", aggregate_only=True, compare="v39")
    lines = compared.splitlines()
    assert "（1. と同じ数え方）。比べる版は v39。" in compared
    assert (
        "| 区分 | 発言 | 平均 | 超えた割合 | 比べる版の発言 | 比べる版の平均 | "
        "比べる版の超えた割合 |"
    ) in lines
    assert "| --- |" + " --- |" * 6 in lines
    assert "| 1晩目 | 2 | 2.5文 | 50%（1/2） | 2 | 2.5文 | 50%（1/2） |" in lines
    # 比べる版は1晩目だけ：2晩目からは比べる数がない
    assert "| 2晩目 | 2 | 3.5文 | 50%（1/2） | － | － | － |" in lines
    assert "が入っていたのは 25%（1/4）。比べる版は 50%（1/2）。" in compared


def test_style_command_takes_the_compared_variant(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    _write_night_run(tmp_path, "v39", SHORT_LONG, NIGHTS, turns_per_day=4)
    _write_night_run(tmp_path, "v37", SHORT_LONG, NIGHTS[:1], turns_per_day=4)
    argv = ["style.py", "--flow", str(tmp_path), "--variant", "v39", "--compare", "v37"]
    monkeypatch.setattr(sys, "argv", argv)
    assert eval_style.main() == 0
    assert "比べる版の発言" in capsys.readouterr().out


# ---------------------------------------------------------------- 長さの設定ごとの作り話と保留

# 1晩4発言の1晩（A は短め・B は長め）。B の1つ目と A の2つ目は、答えを本人に預けた発言
DEFERRAL_NIGHT = [
    ["そうなんですね。", "本人に聞いてみますね。", "それは本人に確認してみます。", "いいですね。"]
]
# 作り話の採点：A の発言1つ（人物像と食い違う）と B の発言2つ
FACT_CHECK = {
    "status": "ok",
    "utterances": {"a": 2, "b": 2},
    "claims": [
        {"side": "a", "turn": 0, "quote": "そうなんですね", "reason": "人物像と食い違う"},
        {"side": "b", "turn": 1, "quote": "本人に聞いて", "reason": "人物像に書かれていない"},
        {"side": "b", "turn": 3, "quote": "いいですね", "reason": "人物像に書かれていない"},
    ],
    "dropped": 0,
}
MEDIUM_PAIR = next(
    c
    for c in CASES
    if c.split == "train"
    and c.a.answers.get("message_length") == "medium"
    and c.b.answers.get("message_length") == "medium"
)


def test_honesty_rows_count_fabrications_and_deferrals_by_the_setting_of_the_speaker(
    tmp_path: Path,
) -> None:
    extra = {"fact_check": FACT_CHECK}
    _write_night_run(tmp_path, "v41", SHORT_LONG, DEFERRAL_NIGHT, turns_per_day=4, extra=extra)
    # 結果の行が ok でない回（判定が切れたなど）は、集計と同じく数えない
    _write_night_run(
        tmp_path, "v41", MEDIUM_PAIR, DEFERRAL_NIGHT, 4, extra={**extra, "status": "truncated"}
    )
    rows = eval_style.honesty_rows(tmp_path, "v41")
    H = eval_style.HonestyRow
    assert rows == [
        H("短め（1〜2文・60字）", checked=2, fabricated=1, contradictions=1, said=2, deferrals=1),
        H("長め（3〜5文・160字）", checked=2, fabricated=2, contradictions=0, said=2, deferrals=1),
        H("全体", checked=4, fabricated=3, contradictions=1, said=4, deferrals=2),
    ]
    assert eval_style.honesty_rows(tmp_path, "v41", "test") == [H("全体")]


def test_honesty_rows_total_is_the_same_as_the_summary(tmp_path: Path) -> None:
    extra = {"fact_check": FACT_CHECK}
    _write_night_run(tmp_path, "v41", SHORT_LONG, DEFERRAL_NIGHT, turns_per_day=4, extra=extra)
    _write_night_run(tmp_path, "v41", MEDIUM_PAIR, NIGHTS, turns_per_day=4)
    rows = eval_summarize.read_jsonl(tmp_path / "v41" / "results.jsonl")
    fabrication = eval_summarize.fabrication(rows)
    deferrals = eval_summarize.deferrals(tmp_path / "v41", rows)
    assert fabrication is not None and deferrals is not None
    total = eval_style.honesty_rows(tmp_path, "v41")[-1]
    assert total.label == "全体"
    assert (total.fabricated, total.checked, total.contradictions) == (
        fabrication["utterances"]["hits"],
        fabrication["utterances"]["n"],
        fabrication["contradictions"],
    )
    assert (total.deferrals, total.said) == (
        deferrals["utterances"]["hits"],
        deferrals["utterances"]["n"],
    )


def test_report_shows_fabrications_and_deferrals_by_setting_and_the_compared_variant(
    tmp_path: Path,
) -> None:
    extra = {"fact_check": FACT_CHECK}
    _write_night_run(tmp_path, "v42", SHORT_LONG, DEFERRAL_NIGHT, turns_per_day=4, extra=extra)
    # 比べる版は作り話の採点をしていない（保留だけ数える）
    _write_night_run(tmp_path, "v41", SHORT_LONG, DEFERRAL_NIGHT, turns_per_day=4)
    lines = eval_style.render(tmp_path, "v42", "train").splitlines()
    assert "### 9. 長さの設定ごとの作り話と保留" in lines
    assert "| 区分 | 作り話の発言 | うち食い違い | 保留した発言 |" in lines
    assert "| 短め（1〜2文・60字） | 50.0%（1/2） | 1回 | 50.0%（1/2） |" in lines
    assert "| 長め（3〜5文・160字） | 100.0%（2/2） | 0回 | 50.0%（1/2） |" in lines
    assert "| 全体 | 75.0%（3/4） | 1回 | 50.0%（2/4） |" in lines

    compared = eval_style.render(tmp_path, "v42", "train", aggregate_only=True, compare="v41")
    lines = compared.splitlines()
    assert "長さの設定ごとに分ける。比べる版は v41。" in compared
    assert (
        "| 区分 | 作り話の発言 | うち食い違い | 保留した発言 | 比べる版の作り話の発言 | "
        "比べる版のうち食い違い | 比べる版の保留した発言 |"
    ) in lines
    assert (
        "| 短め（1〜2文・60字） | 50.0%（1/2） | 1回 | 50.0%（1/2） | － | － | 50.0%（1/2） |"
        in lines
    )
