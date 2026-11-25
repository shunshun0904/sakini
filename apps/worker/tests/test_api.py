import anthropic
import httpx
import pytest
from fastapi.testclient import TestClient

from sakini_worker.api import app, get_persona_generator_dep, get_repository
from sakini_worker.config import Settings, get_settings

from .fakes import FakeMonitoringSource, FakeRepository, complete_answers

USER = "11111111-1111-1111-1111-111111111111"
SECRET = "test-secret"


@pytest.fixture
def repo() -> FakeRepository:
    return FakeRepository()


@pytest.fixture
def client(repo: FakeRepository):
    app.dependency_overrides[get_settings] = lambda: Settings(
        worker_shared_secret=SECRET, supabase_secret_key="unused", conversation_engine="mock"
    )
    app.dependency_overrides[get_repository] = lambda: repo
    yield TestClient(app)
    app.dependency_overrides.clear()


def headers(secret: str = SECRET) -> dict[str, str]:
    return {"X-Internal-Secret": secret}


def test_healthz(client: TestClient) -> None:
    response = client.get("/healthz")
    assert response.status_code == 200
    assert response.json()["engine"] == "mock"


def test_internal_api_requires_shared_secret(client: TestClient) -> None:
    assert client.post("/internal/persona/generate", json={"user_id": USER}).status_code == 401
    response = client.post(
        "/internal/persona/generate", json={"user_id": USER}, headers=headers("wrong")
    )
    assert response.status_code == 401


def test_generate_persona_creates_new_version(client: TestClient, repo: FakeRepository) -> None:
    repo.add_user(USER)
    first = client.post("/internal/persona/generate", json={"user_id": USER}, headers=headers())
    second = client.post("/internal/persona/generate", json={"user_id": USER}, headers=headers())
    assert first.status_code == 200
    assert first.json()["persona"]["version"] == 1
    assert second.json()["persona"]["version"] == 2
    assert second.json()["persona"]["generator"] == {"name": "template", "version": "0.1.0"}
    assert [p["is_active"] for p in repo.personas] == [False, True]


def test_generate_requires_complete_questionnaire(client: TestClient, repo: FakeRepository) -> None:
    repo.add_user(USER, answers=complete_answers(self_intro=""))
    response = client.post("/internal/persona/generate", json={"user_id": USER}, headers=headers())
    assert response.status_code == 412


def test_unknown_user_is_404(client: TestClient) -> None:
    response = client.post("/internal/persona/generate", json={"user_id": USER}, headers=headers())
    assert response.status_code == 404


def test_preview_runs_engine_against_test_counterpart(
    client: TestClient, repo: FakeRepository
) -> None:
    repo.add_user(USER)
    client.post("/internal/persona/generate", json={"user_id": USER}, headers=headers())
    response = client.post("/internal/sessions/preview", json={"user_id": USER}, headers=headers())
    assert response.status_code == 200
    body = response.json()
    assert body["engine"] == {"name": "mock", "version": "0.1.0"}
    assert body["counterpart"]["displayName"] == "ミナト"
    assert "架空の相手" in body["counterpart"]["summary"]
    assert len(body["messages"]) == 12
    assert body["judgment"]["decision"] in ("ok", "ng")


def test_preview_requires_persona(client: TestClient, repo: FakeRepository) -> None:
    repo.add_user(USER)
    response = client.post("/internal/sessions/preview", json={"user_id": USER}, headers=headers())
    assert response.status_code == 412


def test_rejects_malformed_user_id(client: TestClient) -> None:
    response = client.post("/internal/persona/generate", json={"user_id": "x"}, headers=headers())
    assert response.status_code == 422


def test_monitoring_requires_the_secret_and_a_listed_period(client: TestClient) -> None:
    source = FakeMonitoringSource()
    source.add_persona("persona-u1", "u1", style={"tone": "polite"})
    source.add_persona("persona-u2", "u2", style={"tone": "casual"})
    source.add_session(
        "s1",
        "u1",
        "u2",
        "2099-01-01",
        messages=[("a", "はじめまして。"), ("b", "よろしくね！")],
        judgments={"a": ("ok", 0.7), "b": ("ok", 0.8)},
    )
    app.dependency_overrides[get_repository] = lambda: source
    path = "/internal/monitoring/agents"
    assert client.post(path, json={"days": 14}).status_code == 401
    assert client.post(path, json={"days": 10}, headers=headers()).status_code == 422

    response = client.post(path, json={"days": 7}, headers=headers())
    assert response.status_code == 200
    body = response.json()
    assert body["days"] == 7
    assert set(body) == {
        "days",
        "from",
        "to",
        "sessions",
        "judgments",
        "likeness",
        "style",
        "outliers",
    }
    # 既定は14日
    assert client.post(path, json={}, headers=headers()).json()["days"] == 14


class _DownGenerator:
    """Claude API に接続できない人物像の作成。"""

    name = "claude"
    version = "test"

    def generate(self, *args, **kwargs):
        raise anthropic.APIConnectionError(
            request=httpx.Request("POST", "https://api.anthropic.com/v1/messages")
        )


def test_generate_returns_503_when_claude_is_unavailable(
    client: TestClient, repo: FakeRepository
) -> None:
    """Claude API が使えないときは 503（画面は「時間をおいてお試しください」。設計判断 86）。"""
    repo.add_user(USER)
    app.dependency_overrides[get_persona_generator_dep] = lambda: _DownGenerator()
    response = client.post("/internal/persona/generate", json={"user_id": USER}, headers=headers())
    assert response.status_code == 503
    assert response.json()["detail"] == "ai unavailable"
    assert repo.personas == []
