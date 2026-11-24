"""AI の話し方の分析（evals/conversation/style.py）の、記録の読み込みと表の確認。

数え方そのものは tests/test_style_metrics.py で確かめる。
"""

import json
import sys
from pathlib import Path

EVALS = Path(__file__).resolve().parents[1] / "evals"
sys.path[:0] = [str(EVALS / "conversation"), str(EVALS)]

import cases as eval_cases  # noqa: E402
import style as eval_style  # noqa: E402

CASES = eval_cases.load_cases()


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
