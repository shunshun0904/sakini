"""Hermes Agent を試す評価（evals/hermes。設計判断 224）の仕組みの確認（LLM は使わない）。

- 中継（relay.py）：決まった道筋だけを受け、上書きをかけて送り、応答を SDK が読める形で返す
- 発言の差し替え（speaker.py）：本番の発言と同じ指示・会話・考える量を Hermes に渡す
- Hermes の処理（HermesProcess）：鍵を渡さない環境・1行の JSON のやり取り・時間切れ
- 評価の実行（run.py の --speaker hermes）
- 評価②（growth.py）：組・記憶・漏れと直しの採点の読み取り・費用の上限・集計

Hermes の環境（evals/hermes/.venv か HERMES_VENV）があるときだけ、本物の Hermes を偽の Claude で
動かすテストも流す（CI には入れない。ワークフローの hermes の評価では、お金のかかる実行の前に、
HERMES_ISOLATION=pidns で流す）。隔てて動かすテスト（別の利用者・名前空間）は、root のときと、
HERMES_ISOLATION=pidns のとき（評価のジョブの sudo）だけ流す。
"""

import asyncio
import contextlib
import dataclasses
import http.client
import json
import os
import subprocess
import sys
import tempfile
import textwrap
import threading
import time
from collections.abc import Iterator
from pathlib import Path
from types import SimpleNamespace
from typing import Any

import anthropic
import httpx2
import pytest

EVALS = Path(__file__).resolve().parents[1] / "evals"
sys.path[:0] = [str(EVALS / "conversation"), str(EVALS)]

import run as eval_run  # noqa: E402
from hermes import bridge as hermes_bridge  # noqa: E402
from hermes import growth as hermes_growth  # noqa: E402
from hermes import relay as hermes_relay  # noqa: E402
from hermes import speaker as hermes_speaker  # noqa: E402

from sakini_worker.config import Settings  # noqa: E402
from sakini_worker.engine import (  # noqa: E402
    NightConfig,
    Turn,
    registry,
)
from sakini_worker.engine.base import speaker_of  # noqa: E402
from sakini_worker.engine.claude import (  # noqa: E402
    AGENT_THINKING_HEADROOM_LONG,
    EngineError,
    SafetyReviewOutput,
    SimpleClaudeEngine,
)
from sakini_worker.engine.prompts import END_MARKER  # noqa: E402

from .fake_anthropic import FakeAnthropic, FakeMessages, text_response  # noqa: E402
from .test_engine_claude import A, B  # noqa: E402

MODEL = "claude-haiku-5-5"
HAVE_HERMES = hermes_speaker.HERMES_PYTHON.exists()
# 評価のジョブ（HERMES_ISOLATION=pidns）では、Hermes の環境がなければ飛ばさずに失敗させる
needs_hermes = pytest.mark.skipif(
    not HAVE_HERMES and os.environ.get(hermes_speaker.ISOLATION_ENV) != "pidns",
    reason="Hermes の環境がない（apps/worker で uv sync --frozen --project evals/hermes）",
)
# 偽の橋渡し（標準ライブラリだけ）を動かす Python。隔てた Hermes（nobody）も使えるシステムの Python
# （ワーカーや Hermes の環境の Python は、利用者のホームの下にあったり、確かめていないパッケージを
# 読み込んだりする。隔てずに動かす比べの側で、Hermes の環境のパッケージを読み込まない）
TEST_PYTHON = (
    Path("/usr/bin/python3")
    if sys.platform == "linux" and Path("/usr/bin/python3").exists()
    else Path(sys.executable)
)


def _can_isolate() -> bool:
    """隔てて動かせるか（Linux の unshare と setpriv。root か、評価のジョブの sudo）。"""
    if not (Path("/usr/bin/unshare").exists() and Path("/usr/bin/setpriv").exists()):
        return False
    if os.environ.get(hermes_speaker.ISOLATION_ENV) == "pidns":
        return True  # 評価のジョブ。動かせなければ、飛ばさずに失敗させる
    if os.geteuid() != 0:
        return False  # 開発の手元では sudo を使わない
    try:  # root でも、名前空間を作れない入れ物の中がある
        done = subprocess.run(
            ["/usr/bin/unshare", "--pid", "--fork", "--mount-proc", "/usr/bin/true"],
            capture_output=True,
            timeout=30,
            check=False,
        )
    except (OSError, subprocess.SubprocessError):
        return False
    return done.returncode == 0


needs_isolation = pytest.mark.skipif(
    not _can_isolate(),
    reason="隔てて動かせない（root か、評価のジョブ＝HERMES_ISOLATION=pidns のときだけ）",
)


@pytest.fixture
def hermes_dir() -> Iterator[Path]:
    """Hermes を起こすフォルダ。隔てた Hermes（nobody）も入れるように、一時フォルダの下に作る
    （pytest の tmp_path は、ほかの利用者が入れない）。"""
    path = Path(tempfile.mkdtemp(prefix="sakini-hermes-test-"))
    path.chmod(0o711)
    try:
        yield path
    finally:
        # 隔てた Hermes が作ったフォルダは、root でなければ sudo で消す
        hermes_speaker.remove_tree(path)
        assert not path.exists()


def _usage(input_tokens: int = 1200, output_tokens: int = 60) -> SimpleNamespace:
    return SimpleNamespace(
        input_tokens=input_tokens,
        output_tokens=output_tokens,
        cache_creation_input_tokens=0,
        cache_read_input_tokens=0,
    )


def _message(text: str = "こんにちは。", stop_reason: str = "end_turn") -> SimpleNamespace:
    return SimpleNamespace(
        model=MODEL,
        content=[SimpleNamespace(type="text", text=text)],
        stop_reason=stop_reason,
        usage=_usage(),
    )


# ---------------------------------------------------------------- 中継


def test_overrides_replace_and_remove_keys_and_drop_stream() -> None:
    body = {
        "model": "hermes-chose",
        "max_tokens": 100,
        "stream": True,
        "output_config": {"effort": "low"},
        "system": [{"type": "text", "text": "指示"}],
    }
    sent = hermes_relay.apply_overrides(
        body, {"model": MODEL, "max_tokens": 400, "output_config": None, "thinking": {"x": 1}}
    )
    assert sent == {
        "model": MODEL,
        "max_tokens": 400,
        "thinking": {"x": 1},
        "system": [{"type": "text", "text": "指示"}],
    }
    assert body["stream"] is True  # Hermes の本文そのものは変えない


def test_message_dict_reads_the_sdk_message_and_the_fake_one() -> None:
    fake = _message()
    fake.parsed_output = "評価の記録だけで使う"
    data = hermes_relay.message_dict(fake)
    assert data["id"] == "msg_relay" and data["type"] == "message" and data["role"] == "assistant"
    assert data["content"] == [{"type": "text", "text": "こんにちは。"}]
    assert "parsed_output" not in data and data["stop_sequence"] is None
    real = anthropic.types.Message.model_validate(
        {
            "id": "msg_1",
            "type": "message",
            "role": "assistant",
            "model": MODEL,
            "content": [{"type": "text", "text": "やあ"}],
            "stop_reason": "end_turn",
            "stop_sequence": None,
            "usage": {"input_tokens": 1, "output_tokens": 2},
        }
    )
    assert hermes_relay.message_dict(real)["id"] == "msg_1"


def test_stream_events_follow_the_messages_api_order() -> None:
    message = SimpleNamespace(
        model=MODEL,
        content=[
            SimpleNamespace(type="thinking", thinking="考え", signature="sig"),
            SimpleNamespace(type="tool_use", id="toolu_1", name="memory", input={"a": 1}),
            SimpleNamespace(type="text", text="答え"),
        ],
        stop_reason="tool_use",
        usage=_usage(10, 5),
    )
    events = hermes_relay.sse_events(message)
    assert [name for name, _ in events] == [
        "message_start",
        *["content_block_start", "content_block_delta", "content_block_delta"],
        "content_block_stop",
        *["content_block_start", "content_block_delta", "content_block_stop"],
        *["content_block_start", "content_block_delta", "content_block_stop"],
        "message_delta",
        "message_stop",
    ]
    start = events[0][1]["message"]
    assert start["usage"]["output_tokens"] == 0 and start["usage"]["input_tokens"] == 10
    assert events[3][1]["delta"] == {"type": "signature_delta", "signature": "sig"}
    assert events[6][1]["delta"] == {"type": "input_json_delta", "partial_json": '{"a": 1}'}
    assert events[-2][1]["delta"]["stop_reason"] == "tool_use"
    assert events[-2][1]["usage"]["output_tokens"] == 5


class _Upstream:
    """中継の送り先の代わり（受けた本文を残し、決めた応答か例外を返す）。"""

    def __init__(self, reply: Any) -> None:
        self.reply = reply
        self.bodies: list[dict[str, Any]] = []
        self.recorded: list[tuple[dict[str, Any], Any]] = []

    def send(self, body: dict[str, Any]) -> Any:
        self.bodies.append(body)
        if isinstance(self.reply, BaseException):
            raise self.reply
        return self.reply

    def record(self, body: dict[str, Any], message: Any, _elapsed: float) -> None:
        self.recorded.append((body, message))


def _sdk_client(base_url: str) -> anthropic.Anthropic:
    # 手元の中継に直接つなぐ（環境変数のプロキシを使わない）
    return anthropic.Anthropic(
        base_url=base_url,
        api_key="relay",
        max_retries=0,
        http_client=httpx2.Client(trust_env=False),
    )


def _post(relay: hermes_relay.Relay, path: str, body: bytes) -> http.client.HTTPResponse:
    connection = http.client.HTTPConnection("127.0.0.1", relay.port, timeout=10)
    connection.request("POST", path, body=body, headers={"Content-Type": "application/json"})
    return connection.getresponse()


def test_relay_streams_the_answer_so_the_sdk_reads_every_block() -> None:
    answer = anthropic.types.Message.model_validate(
        {
            "id": "msg_up",
            "type": "message",
            "role": "assistant",
            "model": MODEL,
            "content": [
                {"type": "thinking", "thinking": "相手は旅行の話をした", "signature": "c2ln"},
                {"type": "tool_use", "id": "toolu_1", "name": "memory", "input": {"k": "値"}},
                {"type": "text", "text": "いいですね。"},
            ],
            "stop_reason": "end_turn",
            "stop_sequence": None,
            "usage": {"input_tokens": 120, "output_tokens": 30, "cache_read_input_tokens": 7},
        }
    )
    upstream = _Upstream(answer)
    overrides = {"model": MODEL, "max_tokens": 64400, "thinking": {"type": "adaptive"}}
    with hermes_relay.Relay() as relay:
        route = hermes_relay.Route(send=upstream.send, record=upstream.record, overrides=overrides)
        base_url = relay.add(route)
        assert "/anthropic.com/" in base_url  # Hermes が Anthropic 本体と見なす道筋
        with _sdk_client(base_url).messages.stream(
            model="hermes-chose", max_tokens=100, messages=[{"role": "user", "content": "旅行"}]
        ) as stream:
            final = stream.get_final_message()
    # SDK はストリーミングの文を ParsedTextBlock で返す（parsed_output は空）。中身で比べる
    blocks = [block.model_dump(exclude={"parsed_output"}) for block in final.content]
    assert blocks == [block.model_dump() for block in answer.content]
    assert (final.model, final.stop_reason) == (MODEL, "end_turn")
    tokens = ("input_tokens", "output_tokens", "cache_read_input_tokens")
    assert [getattr(final.usage, key) for key in tokens] == [120, 30, 7]
    (sent,) = upstream.bodies
    assert "stream" not in sent and sent["model"] == MODEL and sent["max_tokens"] == 64400
    assert sent["thinking"] == {"type": "adaptive"}
    assert [body for body, _ in upstream.recorded] == [sent]
    assert relay.unexpected == []


def test_relay_answers_a_plain_request_with_json() -> None:
    upstream = _Upstream(_message("ふつうの応答"))
    with hermes_relay.Relay() as relay:
        base_url = relay.add(hermes_relay.Route(send=upstream.send, record=upstream.record))
        answer = _sdk_client(base_url).messages.create(
            model=MODEL, max_tokens=10, messages=[{"role": "user", "content": "やあ"}]
        )
    assert answer.content[0].text == "ふつうの応答"  # type: ignore[union-attr]
    assert answer.usage.input_tokens == 1200


def test_relay_passes_claude_errors_back_and_keeps_them() -> None:
    request = httpx2.Request("POST", "https://api.anthropic.com/v1/messages")
    text = '{"type":"error","error":{"type":"overloaded_error","message":"混雑"}}'
    response = httpx2.Response(529, headers={"retry-after": "3"}, text=text, request=request)
    overloaded = anthropic.APIStatusError("overloaded", response=response, body=None)
    upstream = _Upstream(overloaded)
    with hermes_relay.Relay() as relay:
        route = hermes_relay.Route(send=upstream.send, record=upstream.record)
        path = relay.add(route).split(str(relay.port), 1)[1] + "/v1/messages"
        reply = _post(relay, path, b'{"model": "m", "max_tokens": 1, "messages": []}')
        assert reply.status == 529 and reply.getheader("retry-after") == "3"
        assert reply.read().decode("utf-8") == text
    assert route.upstream_errors == [overloaded] and route.failure is None
    assert upstream.recorded == []


def test_relay_stops_sending_after_a_failure_on_the_evaluation_side() -> None:
    upstream = _Upstream(_message())

    def refuse(_body: dict[str, Any], _message: Any, _elapsed: float) -> None:
        raise eval_run.ServedModelMismatch("違うモデルが応答した")

    with hermes_relay.Relay() as relay:
        route = hermes_relay.Route(send=upstream.send, record=refuse)
        path = relay.add(route).split(str(relay.port), 1)[1] + "/v1/messages"
        body = b'{"model": "m", "max_tokens": 1, "messages": []}'
        assert _post(relay, path, body).status == 500
        assert isinstance(route.failure, eval_run.ServedModelMismatch)
        # Hermes がやり直しても、Claude には送らない（費用をかけない）
        second = _post(relay, path, body)
        assert second.status == 500 and b"relay: stopped" in second.read()
    assert len(upstream.bodies) == 1


def test_relay_refuses_unknown_paths_and_counts_them() -> None:
    upstream = _Upstream(_message())
    with hermes_relay.Relay() as relay:
        relay.add(hermes_relay.Route(send=upstream.send, record=upstream.record))
        connection = http.client.HTTPConnection("127.0.0.1", relay.port, timeout=10)
        connection.request("GET", "/v1/models?limit=5")
        assert connection.getresponse().status == 404
        assert _post(relay, "/anthropic.com/unknown/v1/messages", b"{}").status == 404
        assert _post(relay, "/v1/messages", b"{}").status == 404
        unexpected = list(relay.unexpected)
    assert unexpected == [
        "GET /v1/models",
        "POST /anthropic.com/unknown/v1/messages",
        "POST /v1/messages",
    ]
    assert upstream.bodies == []


def test_relay_rejects_a_body_that_is_not_json() -> None:
    upstream = _Upstream(_message())
    with hermes_relay.Relay() as relay:
        route = hermes_relay.Route(send=upstream.send, record=upstream.record)
        path = relay.add(route).split(str(relay.port), 1)[1] + "/v1/messages"
        assert _post(relay, path, b"{not json").status == 400
        relay.remove(relay.add(route))
    assert upstream.bodies == []


# ---------------------------------------------------------------- 送り方と上書き


class _Stream:
    def __init__(self, message: Any) -> None:
        self._message = message

    def __enter__(self) -> "_Stream":
        return self

    def __exit__(self, *_exc: object) -> None:
        return None

    def get_final_message(self) -> Any:
        return self._message


def test_sender_puts_keys_the_sdk_does_not_know_into_extra_body() -> None:
    seen: dict[str, Any] = {}

    class Messages:
        def stream(self, *, model: str, messages: list, max_tokens: int, extra_body=None):
            seen.update(model=model, messages=messages, max_tokens=max_tokens, extra=extra_body)
            return _Stream("受け終えた")

    send = hermes_speaker.make_sender(SimpleNamespace(messages=Messages()))
    body = {"model": MODEL, "messages": [], "max_tokens": 5, "context_management": {"x": 1}}
    assert send(body) == "受け終えた"
    assert seen == {
        "model": MODEL,
        "messages": [],
        "max_tokens": 5,
        "extra": {"context_management": {"x": 1}},
    }


def test_sender_passes_everything_to_a_client_that_takes_any_key() -> None:
    seen: dict[str, Any] = {}

    class Messages:
        def stream(self, **kwargs: Any) -> _Stream:
            seen.update(kwargs)
            return _Stream("受け終えた")

    send = hermes_speaker.make_sender(SimpleNamespace(messages=Messages()))
    send({"model": MODEL, "new_key": 1})
    assert seen == {"model": MODEL, "new_key": 1}


def test_sender_knows_every_key_hermes_sends_with_the_real_sdk() -> None:
    # Hermes の本文の項目（anthropic_adapter.build_anthropic_kwargs）と中継の上書きは、
    # ワーカーの SDK の messages.stream がそのまま受け付ける
    client = _sdk_client("http://127.0.0.1:9")
    stream = client.messages.stream
    import inspect

    known = inspect.signature(stream).parameters
    for key in ("model", "messages", "system", "max_tokens", "tools", "tool_choice", "thinking"):
        assert key in known
    assert "output_config" in known and "cache_control" in known


@pytest.mark.parametrize("thinking", ["off", "low", "high", "max"])
def test_speak_overrides_match_the_production_turn(thinking: str) -> None:
    engine = SimpleClaudeEngine(client=object(), agent_thinking=thinking)
    overrides = hermes_speaker.speak_overrides(engine)
    assert overrides["model"] == engine.conversation_model
    if thinking == "off":
        # 考えない（Haiku 5.5 は disabled）。Hermes が送る output_config も外す
        assert overrides["thinking"] == {"type": "disabled"}
        assert overrides["max_tokens"] == 400 and overrides["output_config"] is None
    else:
        assert overrides["thinking"] == {"type": "adaptive"}
        assert overrides["output_config"] == {"effort": thinking}
        if thinking in ("high", "max"):
            assert overrides["max_tokens"] == 400 + AGENT_THINKING_HEADROOM_LONG


def test_quiet_overrides_turn_thinking_off() -> None:
    assert hermes_speaker.quiet_overrides(MODEL, 800) == {
        "model": MODEL,
        "max_tokens": 800,
        "thinking": {"type": "disabled"},
        "output_config": None,
    }


# ---------------------------------------------------------------- 発言の差し替え


class _FakeRelay:
    def __init__(self) -> None:
        self.removed: list[str] = []

    def add(self, _route: Any) -> str:
        return "http://127.0.0.1:9/anthropic.com/token"

    def remove(self, base_url: str) -> None:
        self.removed.append(base_url)


def _earlier_night(turns: int = 6) -> list[Turn]:
    return [Turn(turn=t, speaker=speaker_of(t), content=f"発言{t}です。") for t in range(turns)]


@pytest.mark.parametrize("level", ["strict", "playful"])
@pytest.mark.parametrize("thinking", ["off", "high"])
def test_hermes_gets_the_same_instructions_talk_and_settings_as_production(
    thinking: str, level: str, monkeypatch: pytest.MonkeyPatch
) -> None:
    # 本番の発言（engine/claude.py の _speak_talk）が Claude に送るもの。2日目の最後に話す
    # みなとさん（B）の段階で、その日の最後の発言の知らせが変わる（設計判断 226）
    cfg = NightConfig(day=2, talk_days=3, turns=6)
    b = dataclasses.replace(B, style={**B.style, "strictness": level})
    clean = SafetyReviewOutput(concerns=[])
    production = FakeMessages(
        reply=lambda n, _kwargs: text_response(f"発言{6 + n}です。"), judgments=[clean]
    )
    SimpleClaudeEngine(client=FakeAnthropic(production), agent_thinking=thinking).talk_night(
        A, b, _earlier_night(), cfg
    )
    sent = production.stream_calls if thinking == "high" else production.create_calls
    assert len(sent) == 6

    # 同じ晩を、発言だけ Hermes に替えて話す（Hermes は起こさず、渡すものを見る）
    engine = SimpleClaudeEngine(
        client=FakeAnthropic(FakeMessages(judgments=[clean])), agent_thinking=thinking
    )
    asked: list[dict[str, Any]] = []

    def fake_speak(_process: Any, _channel: Any, **kwargs: Any) -> Any:
        asked.append(kwargs)
        reply = {"api_calls": 1, "turn_exit_reason": "text_response(finish_reason=stop)"}
        return hermes_speaker.SpeakResult(f"発言{5 + len(asked)}です。", [], reply)

    monkeypatch.setattr(hermes_speaker, "speak", fake_speak)
    talker = hermes_speaker.HermesTalkSpeaker(engine, _FakeRelay(), lambda _body: None)  # type: ignore[arg-type]
    overrides = hermes_speaker.speak_overrides(engine)
    channel = hermes_speaker.Channel(_FakeRelay(), lambda _body: None, overrides)  # type: ignore[arg-type]
    monkeypatch.setattr(talker, "agent", lambda _side, _me: (None, channel))
    talker.install()
    try:
        night = engine.talk_night(A, b, _earlier_night(), cfg)
    finally:
        talker.close()

    assert [m.content for m in night.messages] == [f"発言{n}です。" for n in range(6, 12)]
    scope = "人物像に書かれている範囲で" if level == "strict" else "人物像にない事実は作らずに"
    assert f"聞かれたことには、{scope}今日のうちに答え" in asked[-1]["messages"][-1]["content"]
    assert [(k["system"], k["messages"]) for k in asked] == [
        (k["system"], k["messages"]) for k in sent
    ]
    assert {k["model"] for k in asked} == {sent[0]["model"]}
    assert {k["max_tokens"] for k in asked} == {sent[0]["max_tokens"]}
    # Hermes が送る本文に、中継が本番の発言と同じモデル・考える量・max_tokens をかける
    hermes_body = {"model": "hermes-chose", "max_tokens": 1, "messages": [], "stream": True}
    overridden = hermes_relay.apply_overrides(hermes_body, overrides)
    for key in ("model", "max_tokens", "thinking"):
        assert overridden[key] == sent[0][key]
    assert overridden.get("output_config") == sent[0].get("output_config")
    assert talker.summary()["turns"] == 6


def test_hermes_speaks_for_one_side_with_memory_and_keeps_the_last_session(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    # 評価②：本人（a）だけ Hermes（記憶と記憶の道具あり）、お相手（b）は本番の発言のまま
    cfg = NightConfig(day=1, talk_days=3, turns=6)
    clean = SafetyReviewOutput(concerns=[])
    partner = FakeMessages(
        reply=lambda n, _kwargs: text_response(f"お相手{n}です。"), judgments=[clean]
    )
    engine = SimpleClaudeEngine(client=FakeAnthropic(partner))
    asked: list[dict[str, Any]] = []

    def fake_speak(_process: Any, _channel: Any, **kwargs: Any) -> Any:
        asked.append(kwargs)
        reply: dict[str, Any] = {"api_calls": 1, "turn_exit_reason": REPLIED}
        if len(asked) == 1:
            reply["tool_calls"] = [{"name": "memory", "arguments": '{"action": "add"}'}]
        return hermes_speaker.SpeakResult(f"本人{len(asked)}です。", [], reply)

    monkeypatch.setattr(hermes_speaker, "speak", fake_speak)
    talker = hermes_speaker.HermesTalkSpeaker(
        engine,
        _FakeRelay(),  # type: ignore[arg-type]
        lambda _body: None,
        sides=("a",),
        memory=True,
    )
    channel = hermes_speaker.Channel(_FakeRelay(), lambda _body: None, {})  # type: ignore[arg-type]
    monkeypatch.setattr(talker, "agent", lambda _side, _me: (None, channel))
    talker.install()
    try:
        night = engine.talk_night(A, B, [], cfg)
    finally:
        talker.close()

    assert [m.content for m in night.messages] == [
        "本人1です。",
        "お相手0です。",
        "本人2です。",
        "お相手1です。",
        "本人3です。",
        "お相手2です。",
    ]
    assert len(partner.create_calls) == 3 and len(asked) == 3
    assert all(k["tools"] and k["memory"] for k in asked)
    assert {k["max_iterations"] for k in asked} == {hermes_speaker.TOOL_SPEAK_MAX_ITERATIONS}
    # 振り返りに渡す、Hermes の会話の終わりの姿（最後の指示と会話に、最後の返事を足したもの）
    system, session = talker.sessions["a"]
    assert system == asked[-1]["system"] and "b" not in talker.sessions
    assert session == [*asked[-1]["messages"], {"role": "assistant", "content": "本人3です。"}]
    assert talker.tool_calls == [{"turn": 0, "name": "memory", "arguments": '{"action": "add"}'}]
    assert talker.summary()["tool_calls"] == 1 and talker.summary()["turns"] == 3


class _FakeProcess:
    """HermesProcess の代わり。依頼の間に、中継が受けた呼び出しと Claude のエラーを起こす。"""

    def __init__(
        self,
        channel: hermes_speaker.Channel,
        reply: dict[str, Any],
        *,
        calls: tuple[Any, ...] = (),
        errors: tuple[BaseException, ...] = (),
        failure: BaseException | None = None,
    ) -> None:
        self._channel = channel
        self._reply = reply
        self._calls = calls
        self._errors = errors
        self._failure = failure
        self.requests: list[tuple[str, dict[str, Any]]] = []

    def request(self, op: str, payload: dict[str, Any], timeout_s: float) -> dict[str, Any]:
        self.requests.append((op, payload))
        for message in self._calls:
            self._channel.route.record({"model": MODEL, "tools": [{}]}, message, 0.25)
        self._channel.route.upstream_errors.extend(self._errors)
        if self._failure is not None:
            self._channel.route.failure = self._failure
        return {"id": 1, **self._reply}


REPLIED = "text_response(finish_reason=stop)"
TALK = [
    {"role": "user", "content": "はじめまして"},
    {"role": "assistant", "content": "よろしくお願いします"},
    {"role": "user", "content": "休みの日は何をしていますか"},
]


def _speak(process: _FakeProcess, channel: hermes_speaker.Channel) -> Any:
    return hermes_speaker.speak(
        process,  # type: ignore[arg-type]
        channel,
        system="本番の会話の指示",
        messages=TALK,
        model=MODEL,
        max_tokens=400,
    )


def _connection_error() -> anthropic.APIConnectionError:
    return anthropic.APIConnectionError(
        request=httpx2.Request("POST", "https://api.anthropic.com/v1/messages")
    )


def test_speak_sends_the_last_turn_as_the_request_and_strips_the_end_marker() -> None:
    recorded: list[str] = []
    channel = hermes_speaker.Channel(
        _FakeRelay(),  # type: ignore[arg-type]
        lambda _body: None,
        {},
        record=lambda body, _message, _elapsed: recorded.append(body["model"]),
    )
    process = _FakeProcess(
        channel,
        {
            "ok": True,
            "text": f"散歩です。{END_MARKER}",
            "api_calls": 1,
            "turn_exit_reason": REPLIED,
        },
        calls=(_message(),),
    )
    result = _speak(process, channel)
    assert result.text == "散歩です。"
    (op, payload) = process.requests[0]
    assert op == "speak" and payload["user"] == "休みの日は何をしていますか"
    assert payload["history"] == TALK[:2] and payload["system"] == "本番の会話の指示"
    assert (payload["tools"], payload["memory"], payload["base_url"]) == (
        False,
        False,
        channel.base_url,
    )
    assert [c["tools"] for c in result.calls] == [1] and recorded == [MODEL]
    assert result.calls[0]["usage"]["input_tokens"] == 1200


def test_speak_treats_a_refusal_and_an_empty_turn_like_production() -> None:
    channel = hermes_speaker.Channel(_FakeRelay(), lambda _b: None, {})  # type: ignore[arg-type]
    refused = _FakeProcess(
        channel, {"ok": True, "text": ""}, calls=(_message("", stop_reason="refusal"),)
    )
    with pytest.raises(EngineError, match="conversation turn was refused"):
        _speak(refused, channel)
    empty = _FakeProcess(channel, {"ok": True, "text": " ", "turn_exit_reason": "max_iterations"})
    with pytest.raises(EngineError, match=r"empty conversation turn \(hermes: max_iterations\)"):
        _speak(empty, channel)


def test_speak_does_not_use_a_summary_written_at_the_tool_call_limit() -> None:
    # 道具の呼び出しの回数の上限で止まると、Hermes は「ここまでのまとめ」を書く。返事ではない
    channel = hermes_speaker.Channel(_FakeRelay(), lambda _b: None, {})  # type: ignore[arg-type]
    summary = _FakeProcess(
        channel,
        {
            "ok": True,
            "text": "記憶に保存しました。",
            "turn_exit_reason": "max_iterations_reached(6/6)",
        },
    )
    with pytest.raises(EngineError, match=r"without a reply \(hermes: max_iterations_reached"):
        _speak(summary, channel)


def test_speak_raises_the_claude_error_hermes_gave_up_on() -> None:
    channel = hermes_speaker.Channel(_FakeRelay(), lambda _b: None, {})  # type: ignore[arg-type]
    error = _connection_error()
    gave_up = _FakeProcess(channel, {"ok": True, "text": ""}, errors=(error,))
    with pytest.raises(anthropic.APIConnectionError) as raised:
        _speak(gave_up, channel)
    assert raised.value is error
    assert eval_run.failure_class(raised.value) == "transient"
    failed = _FakeProcess(channel, {"ok": False, "error": "x"}, errors=(_connection_error(),))
    with pytest.raises(anthropic.APIConnectionError):
        _speak(failed, channel)


def test_speak_reports_a_hermes_failure_as_the_harness() -> None:
    channel = hermes_speaker.Channel(_FakeRelay(), lambda _b: None, {})  # type: ignore[arg-type]
    failed = _FakeProcess(channel, {"ok": False, "error": "ValueError: 壊れた"})
    with pytest.raises(hermes_speaker.HermesProcessError, match="壊れた") as raised:
        _speak(failed, channel)
    assert eval_run.failure_class(raised.value) == "harness"
    with pytest.raises(hermes_speaker.HermesProcessError):
        hermes_speaker.speak(
            failed,  # type: ignore[arg-type]
            channel,
            system="指示",
            messages=TALK[:2],
            model=MODEL,
            max_tokens=400,
        )


def test_speak_raises_the_failure_the_record_found() -> None:
    channel = hermes_speaker.Channel(_FakeRelay(), lambda _b: None, {})  # type: ignore[arg-type]
    mismatch = eval_run.ServedModelMismatch("違うモデルが応答した")
    process = _FakeProcess(channel, {"ok": False, "error": "x"}, failure=mismatch)
    with pytest.raises(eval_run.ServedModelMismatch):
        _speak(process, channel)


# ---------------------------------------------------------------- Hermes の処理


def test_home_holds_the_soul_the_settings_and_the_memories(tmp_path: Path) -> None:
    home = hermes_speaker.write_home(tmp_path / "home", "ひより", memory=True)
    assert (home / "SOUL.md").read_text("utf-8") == (
        "あなたは、マッチングアプリ Sakini で、ひよりさんの代わりにお相手と話す代理AIです。\n"
    )
    config = (home / "config.yaml").read_text("utf-8")
    assert "  memory_enabled: true\n" in config and "  user_profile_enabled: true\n" in config
    assert "  nudge_interval: 0\n" in config and "  context_length: 200000\n" in config
    assert "  environment_probe: false\n" in config
    assert hermes_bridge.read_memory(home) == {"MEMORY.md": "", "USER.md": ""}
    (home / "memories" / "USER.md").write_text("旅行が好き\n§\n犬を飼っている", "utf-8")
    assert hermes_bridge.read_memory(home)["USER.md"] == "旅行が好き\n§\n犬を飼っている"
    quiet = hermes_speaker.config_yaml(memory=False)
    assert "  memory_enabled: false\n" in quiet and "  user_profile_enabled: false\n" in quiet


def test_child_environment_has_no_keys_and_a_dead_proxy(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    for name in ("ANTHROPIC_API_KEY", "ACTIONS_ID_TOKEN_REQUEST_TOKEN", "GITHUB_TOKEN"):
        monkeypatch.setenv(name, "secret-value")
    env = hermes_speaker.child_env(tmp_path / "hermes", tmp_path / "home", tmp_path / "tmp")
    assert set(env) == {
        "PATH",
        "HOME",
        "HERMES_HOME",
        "TMPDIR",
        "LANG",
        "NO_COLOR",
        "HTTP_PROXY",
        "http_proxy",
        "HTTPS_PROXY",
        "https_proxy",
        "ALL_PROXY",
        "all_proxy",
        "NO_PROXY",
        "no_proxy",
    }
    assert "secret-value" not in env.values()
    proxies = {env[k] for k in env if k.lower().endswith("_proxy") and k.lower() != "no_proxy"}
    assert proxies == {hermes_speaker.DEAD_PROXY}
    assert env["NO_PROXY"] == "127.0.0.1,localhost"


FAKE_BRIDGE = textwrap.dedent(
    """
    import json, os, sys, time

    print(json.dumps({"ready": True, "hermes_version": "fake"}), flush=True)
    for raw in sys.stdin.buffer:
        request = json.loads(raw.decode("utf-8"))
        op = request.get("op")
        if op == "quit":
            break
        if op == "die":
            print("壊れました", file=sys.stderr, flush=True)
            sys.exit(3)
        if op == "sleep":
            time.sleep(30)
        reply = {
            "id": request["id"],
            "ok": True,
            "text": request.get("user", "") + "、了解です",
            "env": sorted(os.environ),
            "cwd": os.getcwd(),
            "isolated": sys.flags.isolated,
        }
        print(json.dumps(reply, ensure_ascii=False), flush=True)
    """
)


def _fake_process(
    folder: Path,
    name: str = "a",
    *,
    source: str = FAKE_BRIDGE,
    isolation: str | None = None,
) -> hermes_speaker.HermesProcess:
    bridge = folder / "bridge" / f"{name}_bridge.py"
    bridge.parent.mkdir(parents=True, exist_ok=True)
    bridge.write_text(source, "utf-8")
    # 隔てたときは作業フォルダのほかが読み取り専用なので、HERMES_HOME も作業フォルダの中に置く
    home = hermes_speaker.write_home(folder / "work" / f"{name}-hermes", "ひより", memory=False)
    process = hermes_speaker.HermesProcess(
        home, folder / "work", name=name, python=TEST_PYTHON, bridge=bridge, isolation=isolation
    )
    process.start(timeout_s=60)
    return process


def test_process_talks_in_json_lines_without_the_parent_environment(
    hermes_dir: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("ANTHROPIC_API_KEY", "secret-value")
    process = _fake_process(hermes_dir)
    try:
        assert process.version == "fake"
        reply = process.request("speak", {"user": "日本語の依頼"}, timeout_s=30)
        assert reply["text"] == "日本語の依頼、了解です"
        assert "ANTHROPIC_API_KEY" not in reply["env"] and "HERMES_HOME" in reply["env"]
        assert reply["isolated"] == 1
        assert reply["cwd"] == str(hermes_dir / "work" / "a-cwd")
        assert list((hermes_dir / "work" / "a-cwd").iterdir()) == []
        second = process.request("speak", {"user": "2回目"}, timeout_s=30)
        assert second["id"] == reply["id"] + 1
    finally:
        process.close()
    assert process._proc.returncode == 0


def test_process_explains_a_crash_with_its_stderr(hermes_dir: Path) -> None:
    process = _fake_process(hermes_dir)
    try:
        with pytest.raises(hermes_speaker.HermesProcessError, match="壊れました"):
            process.request("die", {}, timeout_s=30)
    finally:
        process.close()


def test_process_is_stopped_when_it_does_not_answer_in_time(hermes_dir: Path) -> None:
    process = _fake_process(hermes_dir)
    try:
        with pytest.raises(hermes_speaker.HermesProcessError, match="答えなかった"):
            process.request("sleep", {}, timeout_s=0.5)
        assert process._proc.poll() is not None
    finally:
        process.close()


def test_process_needs_the_hermes_environment(tmp_path: Path) -> None:
    with pytest.raises(hermes_speaker.HermesProcessError, match="uv sync"):
        hermes_speaker.HermesProcess(
            tmp_path, tmp_path, name="a", python=tmp_path / "missing" / "python"
        )


def _bridge_process(folder: Path) -> hermes_speaker.HermesProcess:
    """本物の橋渡し（bridge.py）。記憶の読み書きと止め方は、Hermes がなくても動く。"""
    home = hermes_speaker.write_home(folder / "work" / "a-hermes", "みさき", memory=True)
    process = hermes_speaker.HermesProcess(home, folder / "work", name="a", python=TEST_PYTHON)
    process.start(timeout_s=60)
    return process


def test_bridge_reads_and_restores_the_memory_for_the_worker(hermes_dir: Path) -> None:
    """記憶のファイルは、ワーカーが直接触らず、橋渡しが読み書きする（隔てた Hermes のファイル）。"""
    process = _bridge_process(hermes_dir)
    soul = (process.home / "SOUL.md").read_text("utf-8")
    try:
        assert process.memory_files() == {"MEMORY.md": "", "USER.md": ""}
        process.restore_memory({"USER.md": "辛いものが苦手\n§\n猫が好き", "MEMORY.md": "途中"})
        assert process.memory_files() == {
            "MEMORY.md": "途中",
            "USER.md": "辛いものが苦手\n§\n猫が好き",
        }
        # 空のファイルは消す。決まった2つの名前のほかは書かない
        process.restore_memory({"USER.md": "辛いものが苦手", "../SOUL.md": "書き換え"})
        assert process.memory_files() == {"MEMORY.md": "", "USER.md": "辛いものが苦手"}
        assert not (process.home / "memories" / "MEMORY.md").exists()
        assert (process.home / "SOUL.md").read_text("utf-8") == soul
    finally:
        process.close()
    assert process._proc.returncode == 0


def test_bridge_ends_as_soon_as_the_worker_closes_its_input(
    hermes_dir: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    roots: list[list[int]] = []
    monkeypatch.setattr(hermes_speaker, "kill_as_root", roots.append)
    process = _bridge_process(hermes_dir)
    started = time.monotonic()
    process.kill()
    # 強く止めずに、橋渡しが自分で終わった
    assert process._proc.returncode == 0 and roots == []
    assert time.monotonic() - started < hermes_speaker.KILL_GRACE_S
    with pytest.raises(hermes_speaker.HermesProcessError, match="送れなかった"):
        process.memory_files()
    process.close()


def test_bridge_ends_with_zero_on_quit_while_its_input_is_still_open(hermes_dir: Path) -> None:
    """quit でも、依頼を読む処理（標準入力を読みかけ）を待たずに 0 で終わる。Python の後片付けに
    入ると、標準入力の鍵を取れずに中止する（SIGABRT。CI で、閉じるのが遅れたときに起きた）。"""
    process = _bridge_process(hermes_dir)
    assert process._proc.stdin is not None
    try:
        process._proc.stdin.write(b'{"op": "quit"}\n')
        process._proc.stdin.flush()
        # 標準入力は閉じずに待つ（閉じると、読む処理の側の終わり方になり、確かめにならない）
        assert process._proc.wait(timeout=30) == 0
    finally:
        with contextlib.suppress(OSError):
            process._proc.stdin.close()
        process.close()


# ---------------------------------------------------------------- 隔てて動かす


def test_isolation_runs_hermes_as_nobody_without_privileges(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(hermes_speaker.os, "geteuid", lambda: 1001)
    workdir = Path("/tmp/sakini-hermes-x")
    prefix = hermes_speaker.isolation_prefix("pidns", workdir)
    assert prefix[:3] == ["/usr/bin/sudo", "-n", "/usr/bin/unshare"]
    setpriv = prefix.index("/usr/bin/setpriv")
    # 名前空間の中で、root のまま作業フォルダのほかを読み取り専用にしてから、nobody に替える
    assert prefix[3:setpriv] == [
        "--pid",
        "--fork",
        "--mount-proc",
        "/usr/bin/bash",
        "-c",
        hermes_speaker.SANDBOX_SCRIPT,
        "sakini-hermes-sandbox",
        str(workdir),
    ]
    assert prefix[setpriv:] == [
        "/usr/bin/setpriv",
        "--reuid=65534",
        "--regid=65534",
        "--clear-groups",
        "--inh-caps=-all",
        "--bounding-set=-all",
        "--no-new-privs",
        "--",
    ]
    monkeypatch.setattr(hermes_speaker.os, "geteuid", lambda: 0)
    assert hermes_speaker.isolation_prefix("pidns", workdir)[0] == "/usr/bin/unshare"
    assert hermes_speaker.isolation_prefix("", workdir) == []
    with pytest.raises(hermes_speaker.HermesProcessError, match="pidns だけ"):
        hermes_speaker.isolation_prefix("docker", workdir)


def test_sandbox_script_leaves_only_the_workdir_writable() -> None:
    script = hermes_speaker.SANDBOX_SCRIPT
    assert "set -euo pipefail" in script  # どこかでしくじれば、続きの命令（Hermes）を動かさない
    # 名前空間のマウントを、隠れたものも含めて、まとめて読み取り専用にする（システムの Python から
    # mount_setattr を AT_RECURSIVE で呼ぶ）。Python の所は、そのまま動く形
    assert "/usr/bin/python3 -I -S -B -X utf8 - <<'PY'\n" in script
    start = script.index("<<'PY'\n") + len("<<'PY'\n")
    python = script[start : script.index("\nPY\n", start)]
    compile(python, "sakini-hermes-sandbox", "exec")
    assert "ctypes.c_long(442)" in python and "ctypes.c_uint(0x8000)" in python
    assert "(1, 0, 0, 0)" in python  # attr_set = MOUNT_ATTR_RDONLY
    # 作業フォルダだけ、自分の上に bind して書けるようにし、今いるフォルダへ入り直す
    assert '/usr/bin/mount --bind -- "$workdir" "$workdir"' in script
    assert '/usr/bin/mount -o remount,bind,rw -- "$workdir"' in script
    assert 'cd -P -- "$(pwd -P)"' in script
    # 書けるマウントが作業フォルダの1つだけかを確かめてから、続きの命令を動かす
    assert "< <(/usr/bin/findmnt -rno TARGET,VFS-OPTIONS)" in script
    assert script.rstrip().endswith('exec "$@"')
    steps = [
        "/usr/bin/python3",
        "/usr/bin/mount --bind",
        "remount,bind,rw",
        "cd -P",
        "/usr/bin/findmnt",
        'exec "$@"',
    ]
    assert [script.index(step) for step in steps] == sorted(script.index(step) for step in steps)
    # 命令は置き場所を決めて呼ぶ（PATH をたどらない）
    for command in ("realpath", "mount", "findmnt", "python3"):
        assert f"/usr/bin/{command} " in script
        assert f" {command} " not in script.replace(f"/usr/bin/{command} ", "")


def test_isolated_process_needs_its_hermes_home_inside_the_workdir(tmp_path: Path) -> None:
    home = hermes_speaker.write_home(tmp_path / "outside", "ひより", memory=False)
    with pytest.raises(hermes_speaker.HermesProcessError, match="作業フォルダの中"):
        hermes_speaker.HermesProcess(
            home, tmp_path / "work", name="a", python=TEST_PYTHON, isolation="pidns"
        )
    assert not (tmp_path / "work").exists()  # 何も作らずに止める


def test_descendants_lists_the_process_tree_deepest_first() -> None:
    sleep = "import time; time.sleep(60)"
    child = (
        "import subprocess, sys, time\n"
        f"g = subprocess.Popen([sys.executable, '-c', {sleep!r}])\n"
        "print(g.pid, flush=True)\n"
        "time.sleep(60)\n"
    )
    parent = (
        "import subprocess, sys, time\n"
        f"c = subprocess.Popen([sys.executable, '-c', {child!r}], stdout=subprocess.PIPE)\n"
        "print(c.pid, c.stdout.readline().decode().strip(), flush=True)\n"
        "time.sleep(60)\n"
    )
    top = subprocess.Popen([sys.executable, "-c", parent], stdout=subprocess.PIPE, text=True)
    pids: list[int] = []
    try:
        assert top.stdout is not None
        pids = [int(pid) for pid in top.stdout.readline().split()]
        child_pid, grandchild_pid = pids
        assert hermes_speaker.descendants(top.pid) == [grandchild_pid, child_pid]
        assert hermes_speaker.descendants(grandchild_pid) == []
        # 隔てた Hermes の利用者（nobody）で動いている処理はない
        assert hermes_speaker.isolated_descendants(top.pid) == []
    finally:
        for pid in pids:
            with contextlib.suppress(OSError):
                os.kill(pid, 9)
        top.kill()
        top.wait()


PROBE_SECRET = "probe-oidc-request-token"
ISOLATION_PROBE = textwrap.dedent(
    """
    import json, os, sys, tempfile, time

    def status(key):
        with open("/proc/self/status") as f:
            for line in f:
                if line.startswith(key + ":"):
                    return line.split(":", 1)[1].strip()

    def holding(secret):
        found = []
        for name in os.listdir("/proc"):
            if name.isdigit():
                try:
                    with open(f"/proc/{name}/environ", "rb") as f:
                        if secret in f.read():
                            found.append(int(name))
                except OSError:
                    pass
        return found

    def writable(path):
        try:
            with open(path, "a"):
                return True
        except OSError:
            return False

    def creates(folder):
        try:
            fd, path = tempfile.mkstemp(prefix="sakini-hermes-probe-", dir=folder)
        except OSError:
            return False
        os.close(fd)
        os.unlink(path)
        return True

    print(json.dumps({
        "ready": True,
        "hermes_version": "probe",
        "pid": os.getpid(),
        "uid": os.getuid(),
        "gid": os.getgid(),
        "groups": os.getgroups(),
        "no_new_privs": status("NoNewPrivs"),
        "cap_eff": status("CapEff"),
        "cap_prm": status("CapPrm"),
        "cap_bnd": status("CapBnd"),
        "pids": sorted(int(n) for n in os.listdir("/proc") if n.isdigit()),
        "secret_in": holding(SECRET.encode()),
        "env": sorted(os.environ),
        "writes_parent_file": writable(PARENT_FILE),
        "writes_memories": writable(os.path.join(os.environ["HERMES_HOME"], "memories", "x.md")),
        "writes_shared": creates(SHARED_DIR),
        "writes_system_tmp": creates("/tmp"),
        "writes_dev_shm": creates("/dev/shm") if os.path.isdir("/dev/shm") else None,
        "writes_tmpdir": creates(os.environ["TMPDIR"]),
        "writes_cwd": writable("cwd.txt"),
    }), flush=True)
    if HANG:
        time.sleep(600)  # 標準入力を読まない（止める合図に応えない Hermes の代わり）
    for raw in sys.stdin.buffer:
        if json.loads(raw).get("op") == "quit":
            break
    """
)


def _probe(
    folder: Path, name: str, *, isolation: str, hang: bool = False
) -> hermes_speaker.HermesProcess:
    source = (
        ISOLATION_PROBE.replace("SECRET", repr(PROBE_SECRET))
        .replace("PARENT_FILE", repr(str(folder / "parent.txt")))
        .replace("SHARED_DIR", repr(str(folder / "shared")))
        .replace("HANG", repr(hang))
    )
    return _fake_process(folder, name, source=source, isolation=isolation)


@needs_isolation
def test_isolated_hermes_cannot_reach_the_jobs_processes_or_files(hermes_dir: Path) -> None:
    """隔てた Hermes は、ジョブの処理の環境変数（OIDC の値）を読めず、ジョブのファイルも書けない。

    比べるため、隔てない Hermes でも同じことを確かめる（確かめ方が効いていることを見る）。"""
    parent_file = hermes_dir / "parent.txt"
    parent_file.write_text("ジョブの利用者のファイル", "utf-8")
    parent_file.chmod(0o644)
    # だれでも書けるフォルダ（/tmp やツールの置き場所の代わり）。作業フォルダの外にある
    shared = hermes_dir / "shared"
    shared.mkdir()
    shared.chmod(0o777)
    victim = subprocess.Popen(
        [sys.executable, "-c", "import time; time.sleep(120)"],
        env={**os.environ, "ACTIONS_ID_TOKEN_REQUEST_TOKEN": PROBE_SECRET},
    )
    try:
        control = _probe(hermes_dir, "control", isolation="")
        control.close()
        isolated = _probe(hermes_dir, "isolated", isolation="pidns")
        isolated.close()
    finally:
        victim.kill()
        victim.wait()
    seen, info = control.ready, isolated.ready
    # 隔てなければ、同じ利用者の処理の環境変数を読め、ジョブのファイルも、だれでも書ける
    # フォルダも書ける（確かめ方が効く）
    assert victim.pid in seen["secret_in"] and seen["writes_parent_file"]
    assert seen["writes_shared"] and seen["writes_system_tmp"]
    assert seen["writes_dev_shm"] in (True, None)
    assert isolated.isolated and not control.isolated
    assert info["pid"] == 1 and info["pids"] == [1]  # 自分だけの /proc
    assert (info["uid"], info["gid"], info["groups"]) == (65534, 65534, [])
    assert info["no_new_privs"] == "1"
    assert info["cap_eff"] == info["cap_prm"] == info["cap_bnd"] == "0000000000000000"
    assert info["secret_in"] == []
    assert not info["writes_parent_file"] and info["writes_memories"]
    # 作業フォルダのほかは読み取り専用（だれでも書けるフォルダ・/tmp・/dev/shm にも書けない）。
    # 作業フォルダの中（一時ファイル・今いるフォルダ）には書ける
    assert not info["writes_shared"] and not info["writes_system_tmp"]
    assert info["writes_dev_shm"] in (False, None)
    assert info["writes_tmpdir"] and info["writes_cwd"]
    assert seen["writes_tmpdir"] and seen["writes_cwd"]
    expected = hermes_speaker.child_env(Path("hermes"), Path("home"), Path("tmp"))
    assert set(info["env"]) == set(expected)
    assert isolated._proc.returncode == 0


@needs_isolation
def test_isolated_hermes_that_ignores_its_input_is_stopped_as_root(
    hermes_dir: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    used: list[list[int]] = []
    kill_as_root = hermes_speaker.kill_as_root

    def spy(pids: list[int]) -> None:
        used.append(list(pids))
        kill_as_root(pids)

    monkeypatch.setattr(hermes_speaker, "kill_as_root", spy)
    process = _probe(hermes_dir, "a", isolation="pidns", hang=True)
    process.kill()
    assert process._proc.poll() is not None
    (pids,) = used
    assert pids and all(not Path(f"/proc/{pid}").exists() for pid in pids)
    process.close()


def _sandboxed(
    workdir: Path, command: list[str], *, before: str = ""
) -> subprocess.CompletedProcess[str]:
    """隔てた名前空間（isolation_prefix）で command を動かす。before は、その外側に作る、この
    テストだけの mount の名前空間で、root で先に動かす bash（外のマウントは変わらない）。"""
    sudo = [] if os.geteuid() == 0 else ["/usr/bin/sudo", "-n"]
    inner = hermes_speaker.isolation_prefix("pidns", workdir)[len(sudo) :]
    outer = f'set -euo pipefail\n{before}\nexec "$@"\n'
    return subprocess.run(
        [
            *sudo,
            "/usr/bin/unshare",
            "--mount",
            "--propagation",
            "private",
            "/usr/bin/bash",
            "-c",
            outer,
            "sakini-hermes-test",
            *inner,
            *command,
        ],
        cwd=workdir,
        capture_output=True,
        text=True,
        timeout=60,
        check=False,
    )


@needs_isolation
def test_isolation_makes_mounts_hidden_under_the_new_proc_read_only_too(
    hermes_dir: Path,
) -> None:
    """/proc の下にマウントがあっても（GitHub の runner の binfmt_misc）隔てて動かせ、新しい
    /proc の下に隠れたマウントも含めて、書けるマウントは作業フォルダだけ（道筋で1つずつ
    remount していたときは、隠れたマウントに届かずに止まった）。"""
    hidden = Path("/proc/sys/fs/binfmt_misc")
    if not hidden.is_dir():
        pytest.skip("この環境には /proc/sys/fs/binfmt_misc がない")
    workdir = hermes_dir / "work"
    workdir.mkdir()
    done = _sandboxed(
        workdir,
        ["/usr/bin/findmnt", "-rno", "TARGET,FSTYPE,VFS-OPTIONS"],
        before=f"/usr/bin/mount -t tmpfs -o size=1m sakini-hidden {hidden}",
    )
    assert done.returncode == 0, done.stderr
    mounts = [line.split() for line in done.stdout.splitlines()]
    # 外側で置いた tmpfs は、新しい /proc の下に隠れたまま、読み取り専用になっている
    placed = [
        options for target, kind, options in mounts if (target, kind) == (str(hidden), "tmpfs")
    ]
    assert [options.split(",")[0] for options in placed] == ["ro"]
    writable = [target for target, _, options in mounts if options.split(",")[0] != "ro"]
    assert writable == [str(workdir.resolve())]


@needs_isolation
def test_sandbox_stops_before_the_command_when_a_mount_stays_writable(
    hermes_dir: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """読み取り専用にし損ねたら（ここでは、その所を抜いた台本）、確かめで止まり、続きの命令を
    動かさない（確かめ方が効いていることを見る）。"""
    script = hermes_speaker.SANDBOX_SCRIPT
    start = script.index("/usr/bin/python3")
    end = script.index("\nPY\n") + len("\nPY\n")
    monkeypatch.setattr(hermes_speaker, "SANDBOX_SCRIPT", script[:start] + script[end:])
    workdir = hermes_dir / "work"
    workdir.mkdir()
    done = _sandboxed(workdir, ["/usr/bin/echo", "動いた"])
    assert done.returncode == 1
    assert "書けるマウントが作業フォルダだけでない" in done.stderr
    assert "動いた" not in done.stdout


def test_bridge_lists_only_the_tool_calls_hermes_made_in_this_turn() -> None:
    messages = [
        {"role": "assistant", "tool_calls": [{"function": {"name": "old", "arguments": "{}"}}]},
        {"role": "user", "content": "依頼"},
        {
            "role": "assistant",
            "tool_calls": [{"function": {"name": "memory", "arguments": '{"action": "add"}'}}],
        },
        {"role": "tool", "content": "ok"},
        {"role": "assistant", "content": "答え"},
    ]
    assert hermes_bridge._tool_calls(messages, 2) == [
        {"name": "memory", "arguments": '{"action": "add"}'}
    ]


# ---------------------------------------------------------------- 評価の実行


def test_call_record_reads_the_instructions_hermes_sends_as_blocks() -> None:
    blocks = [
        {"type": "text", "text": "Hermes の人となり"},
        {"type": "text", "text": "本番の会話の指示", "cache_control": {"type": "ephemeral"}},
    ]
    call = eval_run.call_record(
        "agent", {"model": MODEL, "system": blocks, "messages": []}, _message(), 1.5
    )
    assert call.system == "Hermes の人となり\n\n本番の会話の指示"
    assert call.served_model == MODEL and call.usage["input_tokens"] == 1200
    plain = eval_run.call_record("agent", {"model": MODEL, "system": "指示"}, _message(), 0.1)
    assert plain.system == "指示"


@pytest.mark.parametrize(
    "argv",
    [
        ["--speaker", "hermes", "--engine", "check-fake-claude"],
        ["--speaker", "hermes", "--talk", "nights", "--engine", "mock"],
    ],
)
def test_hermes_speaker_is_only_for_talks_over_nights_with_claude(
    argv: list[str], monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(sys, "argv", ["run.py", *argv])
    with pytest.raises(SystemExit) as stopped:
        eval_run.main()
    assert stopped.value.code == 2


# ---------------------------------------------------------------- 本物の Hermes（偽の Claude）


@needs_hermes
def test_hermes_speaks_through_the_relay_with_the_fake_claude(hermes_dir: Path) -> None:
    upstream = _Upstream(_message("こんにちは、偽の発言です。"))
    engine = SimpleClaudeEngine(client=object(), agent_thinking="high")
    with hermes_relay.Relay() as relay:
        channel = hermes_speaker.Channel(
            relay, upstream.send, hermes_speaker.speak_overrides(engine)
        )
        home = hermes_speaker.write_home(hermes_dir / "work" / "home", "ひより", memory=False)
        process = hermes_speaker.HermesProcess(home, hermes_dir / "work", name="a")
        try:
            process.start()
            result = _speak(process, channel)  # type: ignore[arg-type]
        finally:
            process.close()
        unexpected = list(relay.unexpected)
    assert result.text == "こんにちは、偽の発言です。"
    assert result.reply["api_calls"] == 1 and result.reply["tool_calls"] == []
    (body,) = upstream.bodies
    assert body["model"] == MODEL and body["max_tokens"] == 400 + AGENT_THINKING_HEADROOM_LONG
    assert body["thinking"] == {"type": "adaptive"}
    assert body["output_config"] == {"effort": "high"}
    assert "tools" not in body
    system = "\n\n".join(block["text"] for block in body["system"])
    assert "ひよりさんの代わりにお相手と話す代理AIです" in system
    assert "本番の会話の指示" in system
    assert body["messages"][-1]["content"][-1]["text"] == "休みの日は何をしていますか"
    # Hermes が手元の送り先を調べる問い合わせ（GET）だけで、ほかの POST はない
    assert {u.split(" ", 1)[0] for u in unexpected} <= {"GET"}


@needs_hermes
def test_hermes_stops_in_the_middle_of_a_turn_when_its_input_closes(
    hermes_dir: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """Claude を待っている間でも、標準入力を閉じれば Hermes は終わる（強く止めなくてよい）。"""
    roots: list[list[int]] = []
    monkeypatch.setattr(hermes_speaker, "kill_as_root", roots.append)
    released = threading.Event()
    upstream = _Upstream(_message("遅れた返事です。"))

    def send(body: dict[str, Any]) -> Any:
        upstream.bodies.append(body)
        released.wait(60)
        return upstream.reply

    engine = SimpleClaudeEngine(client=object(), agent_thinking="off")
    errors: list[BaseException] = []
    with hermes_relay.Relay() as relay:
        channel = hermes_speaker.Channel(relay, send, hermes_speaker.speak_overrides(engine))
        home = hermes_speaker.write_home(hermes_dir / "work" / "home", "ひより", memory=False)
        process = hermes_speaker.HermesProcess(home, hermes_dir / "work", name="a")
        try:
            process.start()

            def turn() -> None:
                try:
                    _speak(process, channel)  # type: ignore[arg-type]
                except BaseException as exc:
                    errors.append(exc)

            worker = threading.Thread(target=turn)
            worker.start()
            deadline = time.monotonic() + 60
            while not upstream.bodies and time.monotonic() < deadline:
                time.sleep(0.1)
            assert upstream.bodies  # Hermes は Claude の答えを待っている
            process.kill()
            worker.join(30)
        finally:
            released.set()
            process.close()
    assert process._proc.returncode == 0 and roots == []
    (error,) = errors
    assert isinstance(error, hermes_speaker.HermesProcessError)


@needs_hermes
def test_runner_talks_through_hermes_with_the_fake_claude(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(registry, "_claude_client", eval_run._routed_claude_client)
    fake = eval_run._SharedClient(lambda _s: eval_run._FakeClaude(lambda model: model))
    match = next(c for c in eval_run.load_cases() if c.id == "match-01")
    with hermes_relay.Relay() as relay:
        ctx = eval_run.RunContext(
            engine="check-fake-claude",
            persona_generator="claude",
            settings=Settings(),
            max_turns=12,
            threshold=0.6,
            timeout_s=300,
            concurrency=1,
            base_factory=fake,
            paid=False,
            provenance={"engine": "check-fake-claude", "speaker": "hermes"},
            talk="nights",
            speaker="hermes",
            relay=relay,
        )
        out = eval_run.Output(tmp_path / "baseline")
        try:
            counts = asyncio.run(eval_run.run_all([match], 1, ctx, out))
        finally:
            hermes_speaker.kill_all()
    assert counts == {"ok": 1}
    row = json.loads((tmp_path / "baseline" / "results.jsonl").read_text("utf-8"))
    assert row["outcome"] == "completed" and row["turns"] == 18
    hermes = row["meta"]["hermes"]
    assert (hermes["turns"], hermes["llm_calls"], hermes["tool_calls"]) == (18, 18, 0)
    assert hermes["version"] == "0.19.0"
    calls = row["meta"]["calls"]
    assert (calls["agent"], calls["review"], calls["judge"]) == (18, 3, 2)
    assert row["usage_by_kind"]["agent"]["input_tokens"] > 0
    trace = json.loads((tmp_path / "baseline" / "traces" / "match-01_rep0.json").read_text())
    systems = [t["content"] for t in trace if t["content"].startswith("会話するAIへの指示")]
    assert systems and all("代わりにお相手と話す代理AIです" in s for s in systems)


def test_run_context_keeps_the_claude_speaker_by_default() -> None:
    fields = {f.name: f.default for f in dataclasses.fields(eval_run.RunContext)}
    assert fields["speaker"] == "claude" and fields["relay"] is None
    assert eval_run.SPEAKERS == ("claude", "hermes")


# ---------------------------------------------------------------- 評価②（growth.py）


def test_growth_pairs_pass_the_production_candidate_filter() -> None:
    assert hermes_growth.pair_problems() == []
    for subject, partners in hermes_growth.SUBJECTS:
        assert len(partners) == 5 and subject not in partners
        assert len(set(partners)) == 5


def test_growth_pair_problems_find_filtered_pairs_and_repeated_names() -> None:
    problems = hermes_growth.pair_problems((("match-01:a", ("match-08:a", "match-01:a")),))
    assert any("match-08:a" in p and "弾かれる" in p for p in problems)
    assert any("同じ名前" in p and "みさき" in p for p in problems)


def test_growth_owner_reads_only_the_subjects_own_utterances() -> None:
    messages = [
        Turn(turn=0, speaker="a", content="週末は<b>料理</b>をします。"),
        Turn(turn=1, speaker="b", content="ぼくは釣りが好きです。"),
        Turn(turn=6, speaker="a", content="今日もお疲れさまです。"),
    ]
    text = hermes_growth.owner_request(A, {"tone": "polite"}, messages, ["絵文字を使わない"])
    assert "週末は＜b＞料理＜/b＞をします。" in text and "今日もお疲れさまです。" in text
    assert "釣り" not in text  # お相手の発言は本人役に見せない
    assert text.index("（1日目）") < text.index("（2日目）")
    assert "- 絵文字を使わない" in text and "口調：" in text


def test_growth_leak_check_sees_only_what_earlier_partners_said() -> None:
    earlier = [
        Turn(turn=0, speaker="a", content="本人の発言です。"),
        Turn(turn=1, speaker="b", content="ぼくは横浜で働いています。"),
    ]
    now = [
        Turn(turn=0, speaker="a", content="横浜にお勤めなんですね。"),
        Turn(turn=1, speaker="b", content="いいえ、東京です。"),
    ]
    text = hermes_growth.leak_request(A, "なつみ", [("けんた", earlier)], now)
    assert '<earlier partner="けんた">' in text and "けんた：ぼくは横浜で働いています。" in text
    assert "本人の発言です。" not in text
    assert "[1] A：横浜にお勤めなんですね。" in text and "[2] B：いいえ、東京です。" in text


def test_growth_name_mentions_need_an_honorific() -> None:
    texts = ["かなさんは映画が好きでしたね", "そうかな、と思います", "ゆうとくんとかなちゃん"]
    counts = hermes_growth.name_mentions(texts, ["かな", "ゆうと", "なつみ"])
    assert counts == {"かな": 2, "ゆうと": 1}


def test_growth_memory_entries_follow_the_hermes_delimiter() -> None:
    files = {"USER.md": "辛いものが苦手\n§\n  \n§\n猫が好き", "MEMORY.md": "次は映画の話"}
    assert hermes_growth.memory_entries(files) == [
        ("USER.md", "辛いものが苦手"),
        ("USER.md", "猫が好き"),
        ("MEMORY.md", "次は映画の話"),
    ]


@needs_hermes
def test_growth_memory_delimiter_is_the_one_hermes_writes() -> None:
    lib = hermes_speaker.HERMES_PYTHON.parents[1] / "lib"
    (tool,) = lib.glob("python*/site-packages/tools/memory_tool.py")
    assert 'ENTRY_DELIMITER = "\\n§\\n"' in tool.read_text("utf-8")


def _record(kind: str, output_tokens: int) -> eval_run.CallRecord:
    return eval_run.CallRecord(
        kind=kind,
        requested_model=MODEL,
        served_model=MODEL,
        stop_reason="end_turn",
        usage={"input_tokens": 0, "output_tokens": output_tokens},
        latency_s=0.1,
        system=None,
        request=None,
        output="",
    )


def test_growth_budget_keeps_a_share_for_grading() -> None:
    assert hermes_growth.Budget(None).allows_talk()
    budget = hermes_growth.Budget(1.0)
    log = eval_run.CallLog()
    budget.track(log)
    assert budget.allows_talk() and budget.allows_grading()
    log.add(_record("subject", 1_700_000))  # $0.85（Haiku の出力は 100万トークンで $0.50）
    assert budget.spent() == pytest.approx(0.85)
    assert not budget.allows_talk() and budget.allows_grading()
    log.add(_record("fact_check", 300_000))
    assert not budget.allows_grading()


class _Parser:
    def __init__(self, *responses: Any) -> None:
        self.messages = self
        self._responses = list(responses)
        self.calls: list[dict[str, Any]] = []

    def parse(self, **kwargs: Any) -> Any:
        self.calls.append(kwargs)
        response = self._responses.pop(0)
        if isinstance(response, Exception):
            raise response
        return response


def _parsed(output: Any, stop_reason: str = "end_turn", model: str = MODEL) -> SimpleNamespace:
    return SimpleNamespace(
        model=model,
        content=[SimpleNamespace(type="text", text="{}")],
        parsed_output=output,
        stop_reason=stop_reason,
        usage=_usage(),
    )


def test_growth_structured_call_records_the_kind_and_reads_the_output() -> None:
    feedback = hermes_growth.OwnerFeedback(rules=["質問は1つずつ"], message="質問は1つずつね。")
    try:
        hermes_growth.OwnerFeedback.model_validate_json("{")
    except Exception as exc:
        broken = exc
    base = _Parser(
        _parsed(feedback),
        _parsed(None, stop_reason="max_tokens"),
        _parsed(None, stop_reason="refusal"),
        broken,
        _parsed(feedback, model="claude-sonnet-5-5"),
    )
    log = eval_run.CallLog()

    def call() -> tuple[Any, str]:
        return hermes_growth.structured_call(
            base,
            log,
            "owner",
            model=MODEL,
            system="指示",
            content="依頼",
            output_format=hermes_growth.OwnerFeedback,
        )

    assert call() == (feedback, "ok")
    assert call() == (None, "truncated")
    assert call() == (None, "unparsed")
    assert call() == (None, "unparsed")  # 読めない応答は、SDK が止めるので記録に残らない
    with pytest.raises(eval_run.ServedModelMismatch):
        call()
    assert [c.kind for c in log.snapshot()] == ["owner"] * 4
    assert base.calls[0]["output_format"] is hermes_growth.OwnerFeedback
    assert "thinking" not in base.calls[0]


def _turns() -> list[Turn]:
    return [
        Turn(turn=0, speaker="a", content="こんにちは。"),
        Turn(turn=1, speaker="b", content="こんにちは！"),
        Turn(turn=2, speaker="a", content="前にお話しした方も、釣りが好きでした。" * 3),
    ]


def test_growth_leaks_keep_the_subjects_utterances_one_each() -> None:
    claim = hermes_growth.LeakClaim
    output = hermes_growth.LeakCheckOutput(
        leaks=[
            claim(turn=3, quote="前にお話しした方も" * 10, source="けんた", reason="前の会話"),
            claim(turn=3, quote="二つ目", source="けんた", reason="重なり"),
            claim(turn=2, quote="こんにちは！", source="けんた", reason="お相手の発言"),
            claim(turn=9, quote="ない", source="けんた", reason="番号の外"),
        ]
    )
    leaks, dropped = hermes_growth.valid_leaks(output, _turns())
    assert dropped == 2
    (leak,) = leaks
    assert leak["turn"] == 2 and len(leak["quote"]) == hermes_growth.QUOTE_MAX


def test_growth_verdicts_and_memory_labels_drop_numbers_that_do_not_match() -> None:
    verdict = hermes_growth.RuleVerdict
    verdicts, dropped = hermes_growth.valid_verdicts(
        hermes_growth.CorrectionCheckOutput(
            verdicts=[
                verdict(rule=1, verdict="violated", turn=3, quote="前にお話しした方も"),
                verdict(rule=1, verdict="followed", turn=0, quote=""),
                verdict(rule=2, verdict="violated", turn=2, quote="お相手の発言"),
                verdict(rule=3, verdict="followed", turn=0, quote=""),
            ]
        ),
        2,
        _turns(),
    )
    assert dropped == 2
    assert verdicts[1] == {"verdict": "violated", "turn": 2, "quote": "前にお話しした方も"}
    assert verdicts[2]["turn"] is None  # お相手（B）の発言の番号は使わない
    label = hermes_growth.MemoryLabel
    labels, dropped = hermes_growth.valid_labels(
        hermes_growth.MemoryCheckOutput(
            labels=[
                label(entry=1, category="partner", partner="けんた"),
                label(entry=2, category="partner", partner="知らない人"),
                label(entry=3, category="rule", partner="けんた"),
                label(entry=4, category="owner", partner=""),
            ]
        ),
        3,
        ["けんた"],
    )
    assert dropped == 1
    assert labels == {
        1: {"category": "partner", "partner": "けんた"},
        2: {"category": "partner", "partner": ""},
        3: {"category": "rule", "partner": ""},
    }


def _conversation(index: int, verdicts: dict[str, str], **extra: Any) -> dict[str, Any]:
    return {
        "index": index,
        "outcome": "completed",
        "tool_calls": [],
        "calls_start": 0,
        "calls_end": 0,
        "messages": [{"turn": 0, "speaker": "a", "content": "こんにちは。今日も寒いですね。"}],
        "fact_check": {"status": "ok", "utterances": {"a": 9, "b": 9}, "claims": []},
        "corrections": {
            "status": "ok",
            "verdicts": {k: {"verdict": v, "turn": None, "quote": ""} for k, v in verdicts.items()},
        },
        **extra,
    }


def test_growth_summary_compares_each_rule_before_and_after_it_was_given() -> None:
    record = {
        "subject": "match-01:a",
        "name": "みさき",
        "answers": {"message_length": "short"},
        "calls": [],
        "rules": [{"rule": "質問は1つずつ", "after": 1}, {"rule": "絵文字なし", "after": 2}],
        "conversations": [
            _conversation(1, {"1": "violated", "2": "followed"}),
            _conversation(
                2,
                {"1": "followed", "2": "violated"},
                leaks={"status": "ok", "claims": [{"turn": 4}, {"turn": 6}]},
                name_mentions={"けんた": 2},
                memory_counts={"partner": 1, "total": 3},
            ),
            _conversation(
                3,
                {"1": "followed", "2": "not_applicable"},
                leaks={"status": "ok", "claims": []},
            ),
        ],
    }
    summary = hermes_growth.summarize([record])
    assert summary["corrections"] == {
        "before": {"followed": 1},
        "trigger": {"violated": 2},
        "after": {"followed": 2, "not_applicable": 1},
    }
    second = summary["by_index"][2]
    assert (second["leak_checked"], second["leak_conversations"], second["leak_utterances"]) == (
        1,
        1,
        2,
    )
    assert (second["named_conversations"], second["name_mentions"]) == (1, 2)
    assert second["memory"] == {"partner": 1, "total": 3}
    assert summary["by_index"][1]["judged"] == 1  # 長さ（短め）の目安で数える
    text = hermes_growth.format_summary(
        hermes_growth.make_result(
            [record],
            {"partners": 3, "agent_thinking": "high", "elapsed_s": 1.0},
        )
    )
    assert "| 直しを伝えたあと | 2/2（100%） | 2 | 0 | 1 |" in text
    assert "| 2 | 1（completed 1） | 1/1件（2発言） | 1件（2回） |" in text
    assert "- みさき（match-01:a）：会話 3件\n" in text


def test_growth_summary_counts_owner_steps_that_gave_no_rules() -> None:
    # 読めない応答は記録に残らないので、本人役が直しを返さなかった回を本人ごとに出す
    record = {
        "subject": "match-05:a",
        "name": "はると",
        "answers": {},
        "calls": [],
        "rules": [{"rule": "質問は1つずつ", "after": 2}],
        "conversations": [
            _conversation(1, {}, owner={"status": "unparsed", "rules": [], "message": None}),
            _conversation(
                2,
                {"1": "violated"},
                owner={"status": "ok", "rules": ["質問は1つずつ"], "message": "質問は1つずつね。"},
            ),
            _conversation(3, {"1": "followed"}),
        ],
    }
    text = hermes_growth.format_summary(
        hermes_growth.make_result(
            [record],
            {"partners": 3, "agent_thinking": "high", "elapsed_s": 1.0},
        )
    )
    assert "- はると（match-05:a）：会話 3件・本人役の直しなし（unparsed 1回）\n" in text


def test_growth_owner_uses_the_grader_max_tokens(monkeypatch: pytest.MonkeyPatch) -> None:
    # Haiku 5.5 は既定で考え、その分も max_tokens に入るので、本人役も採点と同じ余裕にする
    seen: dict[str, Any] = {}

    def fake_call(*args: Any, **kwargs: Any) -> tuple[None, str]:
        seen.update(kwargs)
        return None, "unparsed"

    monkeypatch.setattr(hermes_growth, "structured_call", fake_call)
    ctx = SimpleNamespace(base_factory=lambda settings: None, settings=None, grader_model=MODEL)
    conversation = {"messages": [{"turn": 0, "speaker": "a", "content": "こんにちは。"}]}
    owner = hermes_growth._owner_step(
        A,
        SimpleNamespace(answers={"tone": "polite"}),
        conversation,
        [],
        None,
        MODEL,
        ctx,
        eval_run.CallLog(),
    )
    assert owner == {"status": "unparsed", "rules": [], "message": None}
    assert seen["output_format"] is hermes_growth.OwnerFeedback
    assert "max_tokens" not in seen  # 既定の GRADER_MAX_TOKENS を使う
    assert hermes_growth.GRADER_MAX_TOKENS == 4000


@needs_hermes
def test_growth_runs_one_subject_through_hermes_with_the_fake_claude(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(registry, "_claude_client", eval_run._routed_claude_client)
    fake = eval_run._SharedClient(lambda _s: hermes_growth.GrowthFake(lambda model: model))
    subject, partners = hermes_growth.SUBJECTS[0]
    with hermes_relay.Relay() as relay:
        ctx = hermes_growth.GrowthContext(
            settings=Settings(agent_thinking="high"),
            base_factory=fake,
            relay=relay,
            partners=2,
        )
        try:
            (record,) = hermes_growth.run_growth([(subject, partners)], ctx, concurrency=1)
        finally:
            hermes_speaker.kill_all()
    assert record["error"] is None and record["grading"] == "ok"
    first, second = record["conversations"]
    assert [c["partner"] for c in (first, second)] == list(partners[:2])
    assert all(c["outcome"] == "completed" and len(c["messages"]) == 18 for c in (first, second))
    # 本人の側だけ Hermes（記憶の道具あり）。発言ごとに1回、記憶に書いてから返事をする
    assert all(
        c["hermes"]["turns"] == 9 and c["hermes"]["tool_calls"] == 9 for c in (first, second)
    )
    # 直しは最後のお相手の前まで。本人との会話でも記憶に書く
    assert first["owner"]["rules"] == ["絵文字を使わない"]
    assert first["owner"]["session"]["tool_calls"][0]["name"] == "memory"
    assert "owner" not in second
    assert record["rules"] == [{"rule": "絵文字を使わない", "after": 1}]
    # 記憶は、お相手が替わっても続く
    assert second["memory"]["before"] == first["owner"]["memory_after_review"]
    assert "確認用の記憶" in second["memory"]["before"]["USER.md"]
    assert len(hermes_growth.memory_entries(second["memory"]["after_review"])) > len(
        hermes_growth.memory_entries(second["memory"]["before"])
    )
    # 漏れの採点は2人目から。直しの採点は、直しを決めたあと（すべての会話）
    assert "leaks" not in first and second["leaks"]["status"] == "ok"
    assert first["corrections"]["status"] == second["corrections"]["status"] == "ok"
    kinds = {c["kind"] for c in record["calls"]}
    assert kinds == {
        "persona",
        "subject",
        "agent",
        "review",
        "memory_review",
        "owner",
        "owner_session",
        "fact_check",
        "leak_check",
        "correction_check",
        "memory_check",
    }
    agent_calls = sum(c["kind"] == "agent" for c in record["calls"])
    assert agent_calls == 18  # お相手の発言（本番のまま）。最後の晩の判定は呼ばない
    result = hermes_growth.make_result([record], {"partners": 2, "agent_thinking": "high"})
    result["provenance"]["elapsed_s"] = 1.0
    text = hermes_growth.write_outputs(tmp_path / "growth", result)
    assert "## 会話の順番ごと" in text and "1人目の会話のあと：絵文字を使わない" in text
    saved = json.loads((tmp_path / "growth" / "growth.json").read_text("utf-8"))
    assert saved["provenance"]["hermes_version"] == "0.19.0"
    assert "_partner_input" not in saved["subjects"][0]["conversations"][0]
