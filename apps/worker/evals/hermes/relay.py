"""Hermes Agent から Claude への中継（ワーカーの評価で動かす。設計判断 224）。

Hermes（bridge.py）は、この中継を Anthropic の API として呼ぶ。中継は、決まった道筋
（/anthropic.com/<鍵の代わりの印>/v1/messages）の依頼だけを受け、評価の Claude のクライアント
（GitHub Actions では WIF で認証したもの）で Claude に送り、応答を Hermes に返す。
  - 鍵は Hermes に渡さない（Hermes の環境には、Claude の鍵も GitHub の OIDC の値も置かない）
  - 呼び出しごとに、モデル・トークン数・止まった理由を記録する（評価の1件の費用に入れる）
  - 考える量と max_tokens は、道筋ごとに決めた値で上書きする。Hermes は Haiku に考える設定を
    送らない（anthropic_adapter.build_anthropic_kwargs）ので、発言は本番の日次バッチと同じ
    設定（engine/claude.py の _thinking_options）にそろえる
  - Hermes が付ける beta のヘッダーは送らない（本番の発言も付けていない）

道筋に anthropic.com を入れるのは、Hermes が base_url にこの文字を含むかで Anthropic 本体かを
見分けるため（anthropic_adapter._is_third_party_anthropic_endpoint）。本体でないと見なすと、
道具を使う途中の考えたブロック（thinking）を送り返さず、考える設定と道具の組み合わせが
API に断られる。本番で Hermes を使うなら Anthropic 本体に送るので、それに合わせる。

Claude から受け終えたメッセージを、Hermes が待つ形（ストリーミングの SSE か、ふつうの JSON）に
直して返す（途中経過は流さない。Hermes は手元の送り先には 900 秒まで待つ）。
"""

from __future__ import annotations

import json
import re
import secrets
import sys
import threading
import time
from collections.abc import Callable, Iterable
from dataclasses import dataclass, field
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from typing import Any

import anthropic

HOST = "127.0.0.1"
PATH = re.compile(r"^/anthropic\.com/(?P<token>[A-Za-z0-9_-]+)/v1/messages(?:\?.*)?$")
MAX_BODY_BYTES = 8 * 1024 * 1024
_USAGE_KEYS = (
    "input_tokens",
    "output_tokens",
    "cache_creation_input_tokens",
    "cache_read_input_tokens",
)

# 上書きの値に None を置くと、その項目を本文から外す
Overrides = dict[str, Any]


@dataclass
class Route:
    """1人のエージェント（と使い道）の送り先。"""

    # 本文（dict）を Claude に送り、受け終えたメッセージ（SDK の Message）を返す
    send: Callable[[dict[str, Any]], Any]
    # 送ったあとに呼ぶ（本文・メッセージ・秒）。例外を上げると、Hermes には失敗を返し、
    # その例外を failure に残す（評価の側で、同じ例外として扱う）
    record: Callable[[dict[str, Any], Any, float], None]
    overrides: Overrides = field(default_factory=dict)
    failure: BaseException | None = None
    # Claude が返したエラー（混雑・断りなど）。Hermes にはそのまま返し、ここにも残す
    # （Hermes がやり直しをあきらめたとき、評価の側で一時的な失敗として扱うため）
    upstream_errors: list[BaseException] = field(default_factory=list)


def apply_overrides(body: dict[str, Any], overrides: Overrides) -> dict[str, Any]:
    """Hermes の本文に、道筋の上書きをかける（stream は外す。中継が受け終えてから返す）。"""
    sent = {key: value for key, value in body.items() if key != "stream"}
    for key, value in overrides.items():
        if value is None:
            sent.pop(key, None)
        else:
            sent[key] = value
    return sent


def _plain(value: Any) -> Any:
    """SDK の型（pydantic）・偽の Claude の SimpleNamespace を、JSON にできる形にする。"""
    if hasattr(value, "model_dump"):
        return value.model_dump(mode="json", exclude_none=True)
    if isinstance(value, dict):
        return {key: _plain(item) for key, item in value.items() if item is not None}
    if isinstance(value, list | tuple):
        return [_plain(item) for item in value]
    if hasattr(value, "__dict__"):
        return {key: _plain(item) for key, item in vars(value).items() if item is not None}
    return value


def message_dict(message: Any) -> dict[str, Any]:
    """受け終えたメッセージを、Messages API の応答の形（JSON）にする。"""
    data = _plain(message)
    data.setdefault("id", "msg_relay")
    data.setdefault("type", "message")
    data.setdefault("role", "assistant")
    data.setdefault("stop_sequence", None)
    # 評価の記録に使うだけの項目（偽の Claude の parsed_output）は返さない
    data.pop("parsed_output", None)
    return data


def _usage(message: dict[str, Any]) -> dict[str, int]:
    usage = message.get("usage") or {}
    return {key: int(usage.get(key) or 0) for key in _USAGE_KEYS}


def sse_events(message: Any) -> list[tuple[str, dict[str, Any]]]:
    """受け終えたメッセージを、Messages API のストリーミングと同じ並びのイベントにする。"""
    data = message_dict(message)
    usage = _usage(data)
    events: list[tuple[str, dict[str, Any]]] = [
        (
            "message_start",
            {
                "type": "message_start",
                "message": {
                    "id": data["id"],
                    "type": "message",
                    "role": "assistant",
                    "model": data.get("model"),
                    "content": [],
                    "stop_reason": None,
                    "stop_sequence": None,
                    "usage": {**usage, "output_tokens": 0},
                },
            },
        )
    ]

    def block(index: int, start: dict[str, Any], deltas: Iterable[dict[str, Any]]) -> None:
        events.append(
            (
                "content_block_start",
                {"type": "content_block_start", "index": index, "content_block": start},
            )
        )
        for delta in deltas:
            payload = {"type": "content_block_delta", "index": index, "delta": delta}
            events.append(("content_block_delta", payload))
        events.append(("content_block_stop", {"type": "content_block_stop", "index": index}))

    for index, content in enumerate(data.get("content") or []):
        kind = content.get("type")
        if kind == "text":
            block(
                index,
                {"type": "text", "text": ""},
                [{"type": "text_delta", "text": content.get("text", "")}],
            )
        elif kind == "thinking":
            block(
                index,
                {"type": "thinking", "thinking": "", "signature": ""},
                [
                    {"type": "thinking_delta", "thinking": content.get("thinking", "")},
                    {"type": "signature_delta", "signature": content.get("signature", "")},
                ],
            )
        elif kind == "tool_use":
            arguments = json.dumps(content.get("input") or {}, ensure_ascii=False)
            block(
                index,
                {
                    "type": "tool_use",
                    "id": content.get("id"),
                    "name": content.get("name"),
                    "input": {},
                },
                [{"type": "input_json_delta", "partial_json": arguments}],
            )
        else:
            # redacted_thinking などは、始まりのイベントに中身をすべて入れる
            block(index, content, [])
    events.append(
        (
            "message_delta",
            {
                "type": "message_delta",
                "delta": {
                    "stop_reason": data.get("stop_reason"),
                    "stop_sequence": data.get("stop_sequence"),
                },
                "usage": usage,
            },
        )
    )
    events.append(("message_stop", {"type": "message_stop"}))
    return events


def sse_body(message: Any) -> bytes:
    lines = [
        f"event: {name}\ndata: {json.dumps(payload, ensure_ascii=False)}\n\n"
        for name, payload in sse_events(message)
    ]
    return "".join(lines).encode("utf-8")


def _error_body(kind: str, message: str) -> bytes:
    payload = {"type": "error", "error": {"type": kind, "message": message}}
    return json.dumps(payload, ensure_ascii=False).encode("utf-8")


# 返す前に Hermes が止まった（ワーカーが止めた・時間切れ）ときの、相手のいない書き込みの失敗
_CLIENT_GONE = (BrokenPipeError, ConnectionResetError, ConnectionAbortedError)


class _Server(ThreadingHTTPServer):
    daemon_threads = True

    def handle_error(self, request: Any, client_address: Any) -> None:
        if isinstance(sys.exc_info()[1], _CLIENT_GONE):
            return  # 止めた相手への返事は捨てる（区切り線と経過を出さない）
        super().handle_error(request, client_address)


class Relay:
    """手元（127.0.0.1）だけで待ち受ける中継。道筋ごとに送り先と記録を分ける。"""

    def __init__(self) -> None:
        self._routes: dict[str, Route] = {}
        self._lock = threading.Lock()
        # 決まった道筋以外への依頼（Hermes が手元の送り先を調べるときなど）。数だけ見る
        self.unexpected: list[str] = []
        relay = self

        class Handler(BaseHTTPRequestHandler):
            protocol_version = "HTTP/1.1"

            def log_message(self, format: str, *args: Any) -> None:
                return None  # 依頼ごとの行は出さない（会話の中身は道筋に出ないが、数が多い）

            def do_GET(self) -> None:
                relay._unexpected(self)

            def do_POST(self) -> None:
                relay._handle(self)

        self._server = _Server((HOST, 0), Handler)
        self._thread = threading.Thread(target=self._server.serve_forever, daemon=True)
        self._thread.start()

    @property
    def port(self) -> int:
        return int(self._server.server_address[1])

    def add(self, route: Route) -> str:
        """道筋を足し、Hermes に渡す base_url を返す。"""
        token = secrets.token_urlsafe(16)
        with self._lock:
            self._routes[token] = route
        return f"http://{HOST}:{self.port}/anthropic.com/{token}"

    def remove(self, base_url: str) -> None:
        token = base_url.rstrip("/").rsplit("/", 1)[-1]
        with self._lock:
            self._routes.pop(token, None)

    def close(self) -> None:
        self._server.shutdown()
        self._server.server_close()

    def __enter__(self) -> Relay:
        return self

    def __exit__(self, *_exc: object) -> None:
        self.close()

    # ---------------------------------------------------------------- 依頼の扱い

    def _unexpected(self, handler: BaseHTTPRequestHandler) -> None:
        with self._lock:
            self.unexpected.append(f"{handler.command} {handler.path.split('?')[0][:80]}")
        self._reply(handler, 404, _error_body("not_found_error", "relay: unknown path"))

    def _reply(
        self,
        handler: BaseHTTPRequestHandler,
        status: int,
        body: bytes,
        content_type: str = "application/json",
        headers: dict[str, str] | None = None,
    ) -> None:
        handler.send_response(status)
        handler.send_header("Content-Type", content_type)
        handler.send_header("Content-Length", str(len(body)))
        for key, value in (headers or {}).items():
            handler.send_header(key, value)
        handler.end_headers()
        handler.wfile.write(body)
        handler.wfile.flush()

    def _handle(self, handler: BaseHTTPRequestHandler) -> None:
        match = PATH.match(handler.path)
        with self._lock:
            route = self._routes.get(match.group("token")) if match else None
        if route is None:
            # 本文は読み捨てる（同じつなぎで次の依頼を受けられるように）
            length = int(handler.headers.get("Content-Length") or 0)
            if 0 < length <= MAX_BODY_BYTES:
                handler.rfile.read(length)
            self._unexpected(handler)
            return
        length = int(handler.headers.get("Content-Length") or 0)
        if length <= 0 or length > MAX_BODY_BYTES:
            self._reply(handler, 400, _error_body("invalid_request_error", "relay: bad length"))
            return
        try:
            body = json.loads(handler.rfile.read(length))
        except ValueError:
            self._reply(handler, 400, _error_body("invalid_request_error", "relay: bad json"))
            return
        if route.failure is not None:
            # 評価の側の失敗のあとは、Claude に送らない（Hermes のやり直しで費用をかけない）
            self._reply(handler, 500, _error_body("api_error", "relay: stopped"))
            return
        stream = bool(body.get("stream"))
        sent = apply_overrides(body, route.overrides)
        started = time.monotonic()
        try:
            message = route.send(sent)
        except anthropic.APIStatusError as exc:
            # Claude の断り・混雑などは、同じ状態で Hermes に返す（Hermes が待ってやり直す）
            route.upstream_errors.append(exc)
            headers = {}
            retry_after = exc.response.headers.get("retry-after") if exc.response else None
            if retry_after:
                headers["retry-after"] = retry_after
            text = exc.response.text if exc.response is not None else str(exc)
            self._reply(handler, exc.status_code, text.encode("utf-8"), headers=headers)
            return
        except anthropic.APIConnectionError as exc:
            route.upstream_errors.append(exc)
            self._reply(handler, 502, _error_body("api_error", f"relay: {exc}"))
            return
        except Exception as exc:  # 評価の側の失敗は、記録して Hermes を止める
            route.failure = route.failure or exc
            self._reply(handler, 500, _error_body("api_error", f"relay: {type(exc).__name__}"))
            return
        elapsed = time.monotonic() - started
        try:
            route.record(sent, message, elapsed)
        except Exception as exc:  # 違うモデルが応答したときなど
            route.failure = route.failure or exc
            self._reply(handler, 500, _error_body("api_error", f"relay: {type(exc).__name__}"))
            return
        if stream:
            self._reply(handler, 200, sse_body(message), content_type="text/event-stream")
        else:
            payload = json.dumps(message_dict(message), ensure_ascii=False).encode("utf-8")
            self._reply(handler, 200, payload)
