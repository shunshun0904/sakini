"""Data API の読み込み（日次バッチの負荷試験で見つかった、1000行の上限への対策）。

Data API は、表も DB 関数の結果も1回に最大1000行（max_rows）で打ち切り、知らせない。
1000行を超えても、日次バッチが候補・除く組・未実行の会話・続きを話す会話を全部読むことを確かめる。
あわせて、数晩の会話（設計判断 197）を取る条件と、DB 関数へ渡す中身を確かめる。
"""

from __future__ import annotations

import json
from collections.abc import Callable
from datetime import date, datetime
from typing import Any
from zoneinfo import ZoneInfo

import httpx

from sakini_worker.repository import SupabaseRepository

MAX_ROWS = 1000


class FakeDataApi:
    """Data API の代わり。limit・offset に従い、1回に MAX_ROWS 行までしか返さない。"""

    def __init__(
        self,
        tables: dict[str, list[dict[str, Any]]] | None = None,
        functions: dict[str, Callable[[dict[str, Any]], list[dict[str, Any]]]] | None = None,
    ) -> None:
        self.tables = tables or {}
        self.functions = functions or {}
        self.requests: list[tuple[str, str, dict[str, str], dict[str, Any]]] = []

    def __call__(self, request: httpx.Request) -> httpx.Response:
        path = request.url.path.removeprefix("/rest/v1")
        params = dict(request.url.params)
        body = json.loads(request.content) if request.content else {}
        self.requests.append((request.method, path, params, body))
        if path.startswith("/rpc/"):
            rows = self.functions[path.removeprefix("/rpc/")](body)
        else:
            rows = self.tables[path.removeprefix("/")]
        offset = int(params.get("offset", 0))
        limit = min(int(params.get("limit", MAX_ROWS)), MAX_ROWS)
        return httpx.Response(200, json=rows[offset : offset + limit])

    def calls(self, path: str) -> list[dict[str, str]]:
        return [params for _, p, params, _ in self.requests if p == path]


def repository(api: FakeDataApi) -> SupabaseRepository:
    repo = SupabaseRepository("http://127.0.0.1:1", "secret")
    repo._client.close()
    repo._client = httpx.Client(
        base_url="http://127.0.0.1:1/rest/v1", transport=httpx.MockTransport(api)
    )
    return repo


def test_candidates_and_excluded_pairs_are_read_past_the_row_limit() -> None:
    candidates = [{"user_id": f"u{i:05d}"} for i in range(2345)]
    pairs = [{"user_x": f"u{i:05d}", "user_y": f"u{i + 1:05d}"} for i in range(1500)]
    api = FakeDataApi(
        functions={
            "list_matching_candidates": lambda _: candidates,
            "list_excluded_pairs": lambda _: pairs,
        }
    )
    repo = repository(api)

    assert len(repo.list_matching_candidates()) == 2345
    calls = api.calls("/rpc/list_matching_candidates")
    assert [c["offset"] for c in calls] == ["0", "1000", "2000"]
    # 並びを決めて読む（ページの間で行が抜けたり重なったりしないように）
    assert {c["order"] for c in calls} == {"user_id.asc"}

    assert len(repo.list_excluded_pairs()) == 1500
    assert {c["order"] for c in api.calls("/rpc/list_excluded_pairs")} == {"user_x.asc,user_y.asc"}
    repo.close()


def test_sessions_and_bonus_users_are_read_past_the_row_limit() -> None:
    sessions = [{"id": f"s{i:05d}", "user_a": "a", "user_b": "b"} for i in range(2100)]
    bonus = [{"id": f"r{i:05d}", "user_id": f"u{i:05d}"} for i in range(1200)]
    api = FakeDataApi(tables={"agent_sessions": sessions, "referral_rewards": bonus})
    repo = repository(api)

    assert len(repo.list_queued_sessions()) == 2100
    assert len(repo.list_queued_sessions(limit=1500)) == 1500
    assert len(repo.list_session_load(date(2026, 12, 1))) == 2100
    assert len(repo.list_ai_bonus_users(datetime(2026, 12, 1, tzinfo=ZoneInfo("Asia/Tokyo")))) == (
        1200
    )
    assert all("order" in c for c in api.calls("/agent_sessions"))
    repo.close()


def test_talks_to_continue_are_read_past_the_row_limit() -> None:
    talks = [{"session_id": f"s{i:05d}", "last_talk_on": "2026-11-24"} for i in range(2300)]
    api = FakeDataApi(functions={"list_talks_to_continue": lambda _: talks})
    repo = repository(api)

    assert len(repo.list_talks_to_continue(date(2026, 11, 25), limit=4000)) == 2300
    calls = api.calls("/rpc/list_talks_to_continue")
    assert [c["offset"] for c in calls] == ["0", "1000", "2000"]
    # 古い晩から順に、同じ晩は会話の ID で並べる（ページの間で抜けたり重なったりしないように）
    assert {c["order"] for c in calls} == {"last_talk_on.asc,session_id.asc"}
    bodies = [body for _, path, _, body in api.requests if path == "/rpc/list_talks_to_continue"]
    assert bodies[0] == {"p_run_date": "2026-11-25", "p_limit": 4000}
    repo.close()


def test_talk_messages_are_read_in_order_past_the_row_limit() -> None:
    messages = [{"turn": i, "speaker": "ab"[i % 2], "content": "…"} for i in range(1200)]
    api = FakeDataApi(tables={"agent_messages": messages})
    repo = repository(api)

    assert len(repo.list_talk_messages("s1")) == 1200
    calls = api.calls("/agent_messages")
    assert {c["session_id"] for c in calls} == {"eq.s1"}
    assert {c["order"] for c in calls} == {"turn.asc"}
    repo.close()


class PatchRecorder:
    """PATCH の条件と中身を記録し、決めた行を返す（ほかの実行が先に取っていたら空）。"""

    def __init__(self, rows: list[dict[str, Any]]) -> None:
        self.rows = rows
        self.requests: list[tuple[str, dict[str, str], dict[str, Any]]] = []

    def __call__(self, request: httpx.Request) -> httpx.Response:
        assert request.method == "PATCH"
        params = dict(request.url.params)
        self.requests.append((request.url.path, params, json.loads(request.content)))
        return httpx.Response(200, json=self.rows)


def patch_repository(recorder: PatchRecorder) -> SupabaseRepository:
    repo = SupabaseRepository("http://127.0.0.1:1", "secret")
    repo._client.close()
    repo._client = httpx.Client(
        base_url="http://127.0.0.1:1/rest/v1", transport=httpx.MockTransport(recorder)
    )
    return repo


def test_claiming_the_first_night_sets_how_long_the_talk_lasts() -> None:
    recorder = PatchRecorder([{"id": "s1"}])
    repo = patch_repository(recorder)

    assert repo.claim_new_talk("s1", 1, date(2026, 11, 24), "pa", "pb", "simple", "1.0", 3, 6)
    ((path, params, body),) = recorder.requests
    assert path == "/rest/v1/agent_sessions"
    # まだ始まっていない会話だけを取る
    assert params == {"id": "eq.s1", "status": "eq.queued"}
    assert body["status"] == "running"
    assert body["attempt"] == 1
    assert body["run_date"] == "2026-11-24"
    assert (body["persona_a_id"], body["persona_b_id"]) == ("pa", "pb")
    assert (body["engine_name"], body["engine_version"]) == ("simple", "1.0")
    assert (body["talk_days"], body["turns_per_day"]) == (3, 6)
    assert body["error"] is None
    repo.close()

    # ほかの実行が先に取っていた
    taken = patch_repository(PatchRecorder([]))
    assert not taken.claim_new_talk("s1", 1, date(2026, 11, 24), "pa", "pb", "simple", "1.0", 3, 6)
    taken.close()


def test_claiming_a_later_night_skips_talks_that_already_spoke_tonight() -> None:
    recorder = PatchRecorder([{"id": "s1"}])
    repo = patch_repository(recorder)

    assert repo.claim_talk_night("s1", 2, date(2026, 11, 25), "simple", "1.1")
    ((_, params, body),) = recorder.requests
    # 途中の会話で、前の晩までに話したものだけを取る（同じ晩に2回話さない）
    assert params == {"id": "eq.s1", "status": "eq.talking", "last_talk_on": "lt.2026-11-25"}
    assert body["status"] == "running"
    assert body["attempt"] == 2
    assert body["run_date"] == "2026-11-25"
    # 続きの晩は、いまの会話エンジンの版を残す（何晩・話す人は1晩目のまま変えない）
    assert (body["engine_name"], body["engine_version"]) == ("simple", "1.1")
    assert not {"talk_days", "turns_per_day", "persona_a_id", "persona_b_id"} & body.keys()
    repo.close()


def test_talk_functions_send_their_arguments() -> None:
    results: dict[str, Any] = {
        "save_talk_day": {"saved": True, "status": "talking"},
        "withhold_talk_day": {"withheld": True, "status": "flagged"},
        "release_talk": "talking",
        "end_talk": True,
    }
    bodies: dict[str, dict[str, Any]] = {}

    def handler(request: httpx.Request) -> httpx.Response:
        fn = request.url.path.removeprefix("/rest/v1/rpc/")
        bodies[fn] = json.loads(request.content)
        return httpx.Response(200, json=results[fn])

    repo = SupabaseRepository("http://127.0.0.1:1", "secret")
    repo._client.close()
    repo._client = httpx.Client(
        base_url="http://127.0.0.1:1/rest/v1", transport=httpx.MockTransport(handler)
    )
    message = {"turn": 0, "speaker": "a", "content": "こんにちは", "visible_at": "2026-11-24T20:00"}
    flag = {"speaker": "b", "category": "solicitation_sign", "excerpt": "…"}

    assert repo.save_talk_day("s1", 1, [message], {"input_tokens": 10}, 72, [flag], None) == {
        "saved": True,
        "status": "talking",
    }
    assert repo.withhold_talk_day("s1", 2, [message], {}, [flag]) == {
        "withheld": True,
        "status": "flagged",
    }
    assert repo.release_talk("s1", "x" * 800, attempt=0) == "talking"
    assert repo.end_talk("s1", "unavailable") is True

    assert bodies["save_talk_day"] == {
        "p_session_id": "s1",
        "p_day": 1,
        "p_messages": [message],
        "p_token_usage": {"input_tokens": 10},
        "p_ttl_hours": 72,
        "p_flags": [flag],
        "p_judgments": None,
    }
    assert bodies["withhold_talk_day"] == {
        "p_session_id": "s1",
        "p_day": 2,
        "p_messages": [message],
        "p_token_usage": {},
        "p_flags": [flag],
    }
    # 誤りの説明は500文字までにし、試した回数は渡した値に戻す
    assert bodies["release_talk"] == {
        "p_session_id": "s1",
        "p_error": "x" * 500,
        "p_token_usage": {},
        "p_give_up": False,
        "p_attempt": 0,
    }
    assert bodies["end_talk"] == {"p_session_id": "s1", "p_reason": "unavailable"}
    repo.close()
