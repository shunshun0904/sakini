"""運営のモニタリング（AIの様子）の集計の確認。"""

from datetime import date
from typing import Any

import pytest

from sakini_worker import monitoring
from sakini_worker.repository import SupabaseRepository

from .fakes import FakeMonitoringSource

TODAY = date(2026, 11, 24)
CASUAL = {"tone": "casual", "message_length": "short", "emoji": "often", "interests": ["movies"]}
POLITE = {"tone": "polite", "message_length": "medium", "emoji": "none", "interests": ["travel"]}


def _source() -> FakeMonitoringSource:
    src = FakeMonitoringSource()
    src.add_persona("persona-u1", "u1", style=CASUAL, persona_text="ゆうたさんは穏やかな人です。")
    src.add_persona("persona-u2", "u2", style=POLITE, generator_name="template")
    src.add_persona("persona-u3", "u3", style=POLITE, persona_text="あやねさんは会社員です。")
    # くだけた口調の u1 が、です・ますで話している（設定とずれた AI）
    src.add_session(
        "s1",
        "u1",
        "u2",
        "2026-11-24",
        messages=[
            ("a", "はじめまして、ゆうたです。映画が好きです😊"),
            ("b", "はじめまして。旅行が好きです。"),
            ("a", "そうなんですね。よろしくお願いします🎬"),
            ("b", "よろしくお願いします。"),
        ],
        judgments={"a": ("ok", 0.78), "b": ("ok", 0.72)},
    )
    src.add_session(
        "s2",
        "u1",
        "u3",
        "2026-11-20",
        messages=[("a", "映画とか好きだよ！😊"), ("b", "そうなんですね。")],
        judgments={"a": ("ok", 0.8), "b": ("ng", 0.35)},
    )
    src.add_session("s3", "u2", "u3", "2026-11-23", status="failed", error="unsafe_content")
    src.add_session("s4", "u2", "u3", "2026-11-22", status="failed", error="TimeoutError")
    src.add_session("s5", "u1", "u3", "2026-11-24", status="queued")
    src.add_session("s-old", "u1", "u2", "2026-11-01", messages=[("a", "古い会話です。")])
    src.proposals += [
        {"session_id": "s1", "user_id": "u1", "status": "accepted", "likeness_rating": 2},
        {"session_id": "s1", "user_id": "u2", "status": "accepted", "likeness_rating": 5},
    ]
    src.answers += [
        {"user_id": "u1", "question_id": "self_intro", "answer": "映画が好きな会社員です"},
        {"user_id": "u3", "question_id": "values_note", "answer": "誠実でいたい"},
    ]
    return src


def test_monitoring_counts_sessions_judgments_and_likeness() -> None:
    report = monitoring.agent_monitoring(_source(), 14, TODAY)
    assert (report["from"], report["to"], report["days"]) == ("2026-11-11", "2026-11-24", 14)
    assert report["sessions"] == {
        "total": 5,
        "done": 2,
        "discarded": 1,
        "failed": 1,
        "waiting": 1,
        "proposalPairs": 1,
        "capped": False,
        "limit": monitoring.MAX_SESSIONS,
    }
    judgments = report["judgments"]
    assert (judgments["count"], judgments["ok"], judgments["bothOk"], judgments["sessions"]) == (
        4,
        3,
        1,
        2,
    )
    assert [b["count"] for b in judgments["histogram"]] == [0, 0, 0, 1, 0, 0, 0, 2, 1, 0]
    likeness = report["likeness"]
    assert (likeness["count"], likeness["mean"]) == (2, 3.5)
    assert [d["count"] for d in likeness["distribution"]] == [0, 1, 0, 0, 1]
    tone = {g["value"]: g for g in likeness["bySetting"] if g["question"] == "tone"}
    assert tone["casual"]["mean"] == 2 and tone["polite"]["mean"] == 5


def test_monitoring_reports_style_and_the_speakers_far_from_their_settings() -> None:
    report = monitoring.agent_monitoring(_source(), 14, TODAY)
    style = report["style"]
    assert (style["speakers"], style["people"]) == (4, 3)
    tone = next(r for r in style["adherence"] if r["question"] == "tone" and r["value"] == "casual")
    assert tone["valueLabel"] == "くだけた口調" and tone["speakers"] == 2
    # Claude が書いた人物像は u1 と u3 の2つ（u2 はテンプレート）。u1 の「穏やか」は回答にない
    assert style["addedTraits"]["written"] == 2 and style["addedTraits"]["withAdded"] == 1
    assert style["addedTraits"]["top"] == [{"word": "穏やか", "count": 1}]

    kinds = {k["kind"]: k for k in report["outliers"]}
    assert kinds["casual_but_polite"]["count"] == 1
    (item,) = kinds["casual_but_polite"]["items"]
    assert item == {
        "sessionId": "s1",
        "runDate": "2026-11-24",
        "side": "a",
        "userId": "u1",
        "value": 1.0,
        "unit": "",
    }
    assert kinds["polite_but_casual"]["count"] == 0
    assert set(kinds) == {rule[0] for rule in monitoring.sm.OUTLIER_RULES}


def test_monitoring_counts_the_newest_sessions_up_to_the_limit(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(monitoring, "MAX_SESSIONS", 2)
    report = monitoring.agent_monitoring(_source(), 30, TODAY)
    assert report["sessions"]["capped"] is True and report["sessions"]["total"] == 2


def test_monitoring_with_no_sessions_returns_empty_numbers() -> None:
    report = monitoring.agent_monitoring(FakeMonitoringSource(), 7, TODAY)
    assert report["sessions"]["total"] == 0 and report["style"]["speakers"] == 0
    assert report["judgments"]["mean"] is None and report["likeness"]["mean"] is None


def test_monitoring_accepts_only_the_listed_periods() -> None:
    with pytest.raises(ValueError):
        monitoring.agent_monitoring(FakeMonitoringSource(), 10, TODAY)


def test_repository_reads_every_page_and_splits_long_id_lists(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    repo = SupabaseRepository("http://127.0.0.1:1", "secret")
    calls: list[dict[str, str]] = []

    def fake_get(path: str, params: dict[str, str]) -> list[dict[str, Any]]:
        calls.append(params)
        offset, size = int(params["offset"]), int(params["limit"])
        total = 1005 if path == "/agent_sessions" else 3
        return [{"n": i} for i in range(offset, min(offset + size, total))]

    monkeypatch.setattr(repo, "_get", fake_get)
    assert len(repo.list_sessions_since(TODAY, 2001)) == 1005
    assert [c["offset"] for c in calls] == ["0", "1000"]

    calls.clear()
    assert len(repo.list_sessions_since(TODAY, 1001)) == 1001
    assert [(c["offset"], c["limit"]) for c in calls] == [("0", "1000"), ("1000", "1")]

    calls.clear()
    ids = [f"id-{i:03d}" for i in range(120)]
    repo.list_session_messages(ids)
    assert len(calls) == 3
    assert all(c["session_id"].startswith("in.(") for c in calls)
    assert sum(c["session_id"].count(",") + 1 for c in calls) == 120
    repo.close()


def test_template_text_from_the_claude_generator_is_not_counted_as_written() -> None:
    src = _source()
    # Claude の応答が使えず、テンプレートの文章になった人物像（生成器の名前は claude のまま）
    src.personas[2]["persona_text"] = "あやねさんの代わりに話すAIです。\n・会社員／穏やか"
    report = monitoring.agent_monitoring(src, 14, TODAY)
    assert report["style"]["addedTraits"]["written"] == 1
