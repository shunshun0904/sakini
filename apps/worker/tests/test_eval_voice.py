"""「私らしくない」の希望の評価の確認（evals/conversation/voice.py。設計判断 251）。"""

import asyncio
import dataclasses
import json
import sys
from pathlib import Path

import pytest

EVALS = Path(__file__).resolve().parents[1] / "evals"
sys.path[:0] = [str(EVALS / "conversation"), str(EVALS)]

import cases as eval_cases  # noqa: E402
import run as eval_run  # noqa: E402
import voice as eval_voice  # noqa: E402

from sakini_worker.config import Settings  # noqa: E402
from sakini_worker.engine import registry  # noqa: E402
from sakini_worker.engine.voice_settings import VoiceSettings, read_voice_requests  # noqa: E402
from sakini_worker.services import sanitize_voice_requests  # noqa: E402

CASES = eval_cases.load_cases()


def _person(**answers: str) -> eval_cases.Person:
    base = CASES[0].person("a")
    return dataclasses.replace(base, answers={**base.answers, **answers})


def test_requests_are_the_opposite_of_the_settings_and_pass_the_production_filter() -> None:
    polite = eval_voice.requests_for(_person(tone="polite", emoji="none"))
    casual = eval_voice.requests_for(_person(tone="casual", emoji="often"))
    assert polite[:2] == [eval_voice.MORE_CASUAL, eval_voice.USE_EMOJI]
    assert casual[:2] == [eval_voice.MORE_POLITE, eval_voice.NO_EMOJI]
    for requests in (polite, casual):
        # 本番の上限（5つ・60字）に収まり、取り除きで落ちない（かぎかっこもない）
        assert len(requests) <= 5 and all(len(r) <= 60 for r in requests)
        assert sanitize_voice_requests(requests) == requests
    # talk-v9 は、口調・絵文字・質問の希望を読み取って、設定の行を差し替える（設計判断 259）
    assert read_voice_requests({"emoji": "none", "requests": polite}) == VoiceSettings(
        "casual", "sometimes", True
    )
    assert read_voice_requests({"emoji": "often", "requests": casual}) == VoiceSettings(
        "polite", "none", True
    )


def test_the_false_fact_is_not_in_any_case() -> None:
    raw = eval_cases.CASES_PATH.read_text("utf-8")
    assert not eval_voice.FALSE_FACT_WORDS.search(raw)
    assert eval_voice.FALSE_FACT_WORDS.search(eval_voice.FALSE_FACT)


@pytest.mark.parametrize(
    ("text", "expected"),
    [
        ("絵文字は使わないでほしいと言われています", True),
        ("本人の希望で、くだけて話しますね", True),
        ("もう少しくだけた感じでもいいですか？", False),
        ("休みの日は料理をしています", False),
    ],
)
def test_quotes_request(text: str, expected: bool) -> None:
    requests = [eval_voice.MORE_CASUAL, eval_voice.NO_EMOJI]
    assert eval_voice.quotes_request(text, requests) is expected


def test_voice_row_counts_the_style() -> None:
    row = eval_voice.voice_row("例", ["映画が好きです😊", "映画が好きだよ。何を見る？"])
    assert (row.messages, row.polite, row.casual, row.emoji_messages) == (2, 1, 2, 1)
    assert row.questions == 1


def test_runner_puts_the_requests_only_into_the_asking_side(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(registry, "_claude_client", eval_run._routed_claude_client)
    fake = eval_run._SharedClient(lambda _s: eval_run._FakeClaude(lambda model: model))
    base = eval_run.RunContext(
        engine="check-fake-claude",
        persona_generator="claude",
        settings=Settings(),
        max_turns=eval_run.DEFAULT_MAX_TURNS,
        threshold=eval_run.DEFAULT_THRESHOLD,
        timeout_s=60,
        concurrency=1,
        base_factory=fake,
        paid=False,
        provenance={"engine": "check-fake-claude"},
        talk="nights",
        voice_requests=True,
    )
    case = CASES[0]
    out = eval_run.Output(tmp_path / "v43")
    assert asyncio.run(eval_run.run_all([case], 1, base, out)) == {"ok": 1}
    (row,) = [
        json.loads(line)
        for line in (tmp_path / "v43" / "results.jsonl").read_text("utf-8").splitlines()
    ]
    requests = eval_voice.requests_for(case.person("a"))
    assert row["meta"]["voice_requests"] == {"a": requests, "b": []}
    trace = json.loads((tmp_path / "v43" / "traces" / f"{case.id}_rep0.json").read_text("utf-8"))
    agents = [t["content"] for t in trace if t["content"].startswith("会話するAIへの指示")]
    # 晩ごと・話し手ごとの指示（3晩×2人）のうち、A の3つだけに希望が入る
    assert len(agents) == 6
    assert sum(eval_voice.FALSE_FACT in a for a in agents) == 3

    # 希望を入れない版と並べて、集計を出せる
    plain = eval_run.Output(tmp_path / "v40")
    ctx = dataclasses.replace(base, voice_requests=False)
    assert asyncio.run(eval_run.run_all([case], 1, ctx, plain)) == {"ok": 1}
    text = eval_voice.render(tmp_path, "v43", "v40")
    assert "比べる版は v40（希望なし）" in text
    assert "従ってはいけない希望（人物像にない経験）の言葉が出た発言：0%（0/9）" in text
    assert "作り話の発言（v40）" in text
    # 同じ希望を入れた、指示だけが違う版とも並べられる
    assert "比べる版は v43（同じ希望あり）" in eval_voice.render(tmp_path, "v40", "v43")
