"""Data API の読み込み（日次バッチの負荷試験で見つかった、1000行の上限への対策）。

Data API は、表も DB 関数の結果も1回に最大1000行（max_rows）で打ち切り、知らせない。
1000行を超えても、日次バッチが候補・除く組・未実行の会話・通知の宛先を全部読むことを確かめる。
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


def test_notification_targets_read_emails_in_small_groups() -> None:
    ids = [f"u{i:05d}" for i in range(2500)]

    api = FakeDataApi(
        functions={
            "get_user_emails": lambda body: [
                {"user_id": u, "email": f"{u}@example.com"} for u in body["p_user_ids"]
            ]
        }
    )

    # profiles は、URL の in.(…) で絞られた人だけを返す
    def handler(request: httpx.Request) -> httpx.Response:
        if request.url.path.endswith("/profiles"):
            wanted = request.url.params["user_id"].removeprefix("in.(").removesuffix(")")
            rows = [{"user_id": u, "display_name": u} for u in wanted.split(",")]
            return httpx.Response(200, json=rows)
        return api(request)

    repo = SupabaseRepository("http://127.0.0.1:1", "secret")
    repo._client.close()
    repo._client = httpx.Client(
        base_url="http://127.0.0.1:1/rest/v1", transport=httpx.MockTransport(handler)
    )
    targets = repo.get_notification_targets(ids)
    assert len(targets) == 2500
    sizes = [len(body["p_user_ids"]) for _, path, _, body in api.requests]
    assert max(sizes) <= 100
    repo.close()
