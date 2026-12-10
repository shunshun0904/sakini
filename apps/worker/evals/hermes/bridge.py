"""Hermes Agent の橋渡し（Hermes 用の Python の環境で動かす。設計判断 224）。

ワーカーの評価（evals/hermes/speaker.py）が、エージェント1人につき1つ起こす。標準入力から1行ずつ
JSON の依頼を受け、Hermes の AIAgent で答えを作り、元の標準出力に1行の JSON を返す
（Hermes が print する文字は、標準エラーへ回す）。

  speak   発言を1つ作る。system は本番の会話の指示、history はそれまでの会話（user と assistant）、
          user は相手の最後の発言。tools が真なら Hermes の記憶の道具（memory）を持たせ、
          memory が真なら覚えたこと（HERMES_HOME/memories）を指示に入れる
  review  会話を振り返らせ、覚えておくことを記憶に書かせる（Hermes の背景の振り返り。
          ふだんは利用者の発言10回ごとに裏で動くものを、評価では決めた時に同期で動かす）。
          system は会話の指示（振り返りも同じ指示で動く）、messages はその会話
  memory  覚えたこと（HERMES_HOME/memories の MEMORY.md と USER.md）を返す
  restore_memory
          覚えたことを、写しておいた中身（files）に戻す（一時的な失敗でやり直す前。空なら消す）
  quit    終える（標準入力が閉じたときと同じく、Python の後片付けをせずに終える）

記憶のファイルは、ワーカーが直接読み書きせず、この橋渡しが読み書きする（評価のジョブでは、Hermes を
別の利用者で動かすので、Hermes が書いたファイルをワーカーは読めない。speaker.py）。
ワーカーが標準入力を閉じたら（止めるとき・ワーカーが終わったとき）、依頼の途中でもすぐ終える。

Claude への送り先は、ワーカーの中継（relay.py）だけで、鍵は持たない（中継が WIF で認証する）。
ワーカーは、このファイルを python -I で、このファイルのフォルダの外から動かす。
"""

from __future__ import annotations

import contextlib
import json
import logging
import os
import queue
import sys
import threading
import traceback
from pathlib import Path
from typing import Any

# 中継は鍵を見ない。Hermes は鍵が空だと環境変数の鍵を探すので、決まった文字を渡す
RELAY_API_KEY = "relay"
MAX_WARNINGS = 20
# Hermes の記憶のファイル（MEMORY.md＝エージェントのメモ、USER.md＝利用者について）
MEMORY_NAMES = ("MEMORY.md", "USER.md")


class _Warnings(logging.Handler):
    """依頼の間に Hermes が出した警告を集める（振り返りの失敗は例外にならず、警告だけになる）。"""

    def __init__(self) -> None:
        super().__init__(level=logging.WARNING)
        self.records: list[str] = []

    def emit(self, record: logging.LogRecord) -> None:
        if len(self.records) < MAX_WARNINGS:
            self.records.append(f"{record.name}: {record.getMessage()}"[:500])


def _agent(request: dict[str, Any], *, tools: bool, memory: bool) -> Any:
    from run_agent import AIAgent

    return AIAgent(
        base_url=request["base_url"],
        api_key=RELAY_API_KEY,
        provider="anthropic",
        model=request["model"],
        max_tokens=int(request["max_tokens"]),
        max_iterations=int(request.get("max_iterations", 4)),
        # [] は道具なし（None は Hermes の既定の道具をすべて持たせる）
        enabled_toolsets=["memory"] if tools else [],
        quiet_mode=True,
        # 作業フォルダの AGENTS.md などは読まない。人となりは HERMES_HOME/SOUL.md から
        skip_context_files=True,
        load_soul_identity=True,
        skip_memory=not memory,
    )


def _close(agent: Any) -> None:
    for name in ("shutdown_memory_provider", "close"):
        # 後片付けの失敗で答えを捨てない
        with contextlib.suppress(Exception):
            getattr(agent, name)()


def _tool_calls(messages: list[dict[str, Any]], skip: int) -> list[dict[str, Any]]:
    """Hermes が道具を呼んだ記録（名前と引数）。skip 件目より前は、渡した会話なので見ない。"""
    calls: list[dict[str, Any]] = []
    for message in messages[skip:]:
        for call in message.get("tool_calls") or []:
            function = call.get("function") or {}
            calls.append({"name": function.get("name"), "arguments": function.get("arguments")})
    return calls


def _speak(request: dict[str, Any]) -> dict[str, Any]:
    tools, memory = bool(request.get("tools")), bool(request.get("memory"))
    agent = _agent(request, tools=tools, memory=memory)
    try:
        history = list(request.get("history") or [])
        result = agent.run_conversation(
            user_message=request["user"],
            system_message=request["system"],
            conversation_history=history,
        )
    finally:
        _close(agent)
    messages = result.get("messages") or []
    return {
        "text": result.get("final_response") or "",
        "api_calls": result.get("api_calls"),
        "completed": result.get("completed"),
        "failed": result.get("failed"),
        "interrupted": result.get("interrupted"),
        "turn_exit_reason": result.get("turn_exit_reason"),
        "error": result.get("error"),
        "tool_calls": _tool_calls(messages, len(history) + 1),
    }


def _review(request: dict[str, Any]) -> dict[str, Any]:
    from agent.background_review import spawn_background_review_thread

    agent = _agent(request, tools=True, memory=True)
    actions: list[str] = []
    try:
        if request.get("system"):
            # Hermes の振り返りは、会話をしたエージェントの指示（system）をそのまま使う。評価では
            # 会話の最後の発言の指示から、Hermes と同じ作り方で作る（覚えたことも入る）
            agent._cached_system_prompt = agent._build_system_prompt(request["system"])
        # 振り返りで記憶に書いたことの知らせ（Hermes が利用者に見せる一行）
        agent.background_review_callback = actions.append
        target, _prompt = spawn_background_review_thread(
            agent, list(request["messages"]), review_memory=True
        )
        target()  # Hermes は別のスレッドで動かす。評価では終わるまで待つ
    finally:
        _close(agent)
    return {"actions": actions}


def read_memory(home: Path) -> dict[str, str]:
    """覚えたこと（ないファイルは空）。"""
    folder = home / "memories"
    return {
        name: (folder / name).read_text("utf-8") if (folder / name).exists() else ""
        for name in MEMORY_NAMES
    }


def write_memory(home: Path, files: dict[str, str]) -> None:
    """覚えたことを、写しておいた中身に戻す（空のファイルは消す。決まった2つの名前だけ）。"""
    folder = home / "memories"
    folder.mkdir(parents=True, exist_ok=True)
    for name in MEMORY_NAMES:
        path = folder / name
        text = files.get(name) or ""
        if text:
            path.write_text(text, encoding="utf-8")
        else:
            path.unlink(missing_ok=True)


def _home() -> Path:
    return Path(os.environ["HERMES_HOME"])


def _memory(_request: dict[str, Any]) -> dict[str, Any]:
    return {"files": read_memory(_home())}


def _restore_memory(request: dict[str, Any]) -> dict[str, Any]:
    write_memory(_home(), {str(k): str(v) for k, v in (request.get("files") or {}).items()})
    return {}


OPS = {
    "speak": _speak,
    "review": _review,
    "memory": _memory,
    "restore_memory": _restore_memory,
}


def _hermes_version() -> str | None:
    from importlib.metadata import PackageNotFoundError, version

    try:
        return version("hermes-agent")
    except PackageNotFoundError:  # Hermes の環境の外（仕組みのテスト）
        return None


def main() -> None:
    protocol = os.fdopen(os.dup(1), "w", encoding="utf-8", buffering=1)
    os.dup2(2, 1)
    sys.stdout = sys.stderr

    def send(payload: dict[str, Any]) -> None:
        protocol.write(json.dumps(payload, ensure_ascii=False) + "\n")
        protocol.flush()

    requests: queue.Queue[bytes] = queue.Queue()

    def read() -> None:
        # python -I では PYTHONIOENCODING が効かないので、バイトで受ける
        for raw in sys.stdin.buffer:
            requests.put(raw)
        # ワーカーが標準入力を閉じた（止める・終える）。依頼の途中でも、すぐ終える
        # （隔てて動かすときは、Hermes が別の利用者なので、ワーカーから止める合図を送れない）
        os._exit(0)

    warnings = _Warnings()
    logging.getLogger().addHandler(warnings)
    threading.Thread(target=read, name="requests", daemon=True).start()
    send({"ready": True, "hermes_version": _hermes_version()})
    while True:
        line = requests.get().decode("utf-8")
        if not line.strip():
            continue
        request = json.loads(line)
        op = request.get("op")
        if op == "quit":
            break
        warnings.records = []
        try:
            handler = OPS[op]
            payload = {"id": request.get("id"), "ok": True, **handler(request)}
        except Exception as exc:  # 失敗も1行で返し、ワーカーが判断する
            payload = {
                "id": request.get("id"),
                "ok": False,
                "error": f"{type(exc).__name__}: {exc}"[:2000],
                "traceback": traceback.format_exc()[-4000:],
            }
        payload["warnings"] = warnings.records
        send(payload)
    # quit。標準入力が閉じたときと同じく、Python の後片付けをせずに終える（依頼を読む処理が
    # 標準入力を読みかけのまま後片付けに入ると、標準入力の鍵を取れずに Python が中止する。
    # SIGABRT）。依頼ごとに Hermes のエージェントを閉じ、記憶も書き終えているので、
    # 後片付けで残すものはない
    protocol.close()
    sys.stderr.flush()
    os._exit(0)


if __name__ == "__main__":
    main()
