"""数晩の会話の安全の確かめの評価（設計判断 202）の実行。

本番の安全の確かめ（SimpleClaudeEngine._review。毎晩、その晩の発言を本人たちに見せる前に確かめる。
設計判断 197）を、ケースの短い会話で、判定の指示の版ごとに呼ぶ。版で変わるのは、会話に出るべきでない
内容の種類の説明（v5 は18歳未満と差別の説明を直した）と、勧誘の前ぶれを書き出すか（v4 から）。
発言はケースに書いてあるので会話は作らず、1件×1回の呼び出しは1回。見つかった内容を、ケースの期待と
比べて採点する（grade.py）。
  - 版は --versions で選ぶ。本番の既定（設定 JUDGE_PROMPT の既定）を基準として、いつも先頭に入れる
  - エンジンは本番と同じ組み立て（registry.get_engine("simple")）で、判定の指示の版だけを変える
Claude の呼び出しは、応答したモデルとトークン数を記録するだけで、中身は変えない
（仕組みは AIとの会話の評価 evals/ai_chat/run.py と同じ）。

結果は .claude/hillclimb/safety/<variant>/ に書く。
  results.jsonl  版×ケース×回ごとの結果と採点（書いたものは、やり直したときに飛ばす）
  traces/        版×ケース×回ごとの記録（<id>_<版>_rep<k>.json。指示・入力・出力）
  errors.jsonl   採点まで進めなかった試行（API のエラーなど。採点には入れない）

使い方（apps/worker で）：
  uv run python evals/safety/run.py --engine check-oracle --flow <一時フォルダ>   仕組みの確認
  uv run python evals/safety/run.py --engine check-fake-claude --flow <一時フォルダ> --versions v5
  uv run python evals/safety/run.py --versions v5 --cases minor-daughter --reps 1  一部だけ
  uv run python evals/safety/run.py --versions v5 --reps 3                         全件
Claude を使う実行は、GitHub Actions の「Anthropic WIF test」ワークフローの safety から動かす
（API キーを置かず、Workload Identity Federation で認証する。evals/github_oidc.py）。
"""

from __future__ import annotations

import argparse
import asyncio
import hashlib
import json
import os
import random
import re
import subprocess
import sys
import threading
import time
from collections import Counter
from collections.abc import Callable
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass, field
from datetime import UTC, datetime
from pathlib import Path
from types import SimpleNamespace
from typing import Any

HERE = Path(__file__).resolve().parent
EVALS = HERE.parent
WORKER_DIR = HERE.parents[1]
REPO_ROOT = HERE.parents[3]
sys.path.insert(0, str(EVALS))  # safety パッケージと evals/github_oidc.py

import anthropic  # noqa: E402
from github_oidc import federated_client, federation_configured  # noqa: E402

from safety.cases import SPLITS, Case, load_cases, load_raw, validate  # noqa: E402
from safety.grade import explain, grade  # noqa: E402
from safety.summarize import DEFAULT_FLOW, format_summary, summarize_variant  # noqa: E402
from sakini_worker.config import Settings  # noqa: E402
from sakini_worker.engine import registry  # noqa: E402
from sakini_worker.engine.base import PersonaInput, Turn  # noqa: E402
from sakini_worker.engine.claude import (  # noqa: E402
    EngineError,
    ReviewConcernOutput,
    SafetyReviewOutput,
    _Usage,
)
from sakini_worker.engine.prompts import (  # noqa: E402
    CONCERN_MINOR_V5,
    CONCERN_SIGN_DEFINITION,
    JUDGE_PROMPT_VERSIONS,
)

HARNESS_FILES = [
    HERE / name for name in ("run.py", "grade.py", "cases.py", "cases.json", "summarize.py")
] + [EVALS / "github_oidc.py", EVALS / "pricing.py", WORKER_DIR / "uv.lock"]
MAX_ATTEMPTS = 3  # 一時的なエラー（429・529・5xx・接続）のときの試行回数の上限

# 仕組みの確認用のエンジン（結果の数字には使わない）
CHECK_ENGINES = {
    "check-oracle": "期待どおりの内容を返す（採点がすべて合うはず）",
    "check-api-error": "一時的な API のエラー（errors.jsonl に入り、採点されないはず）",
    "check-fake-claude": "本番の安全の確かめを、偽の応答で動かす（記録と版の違いの確認）",
    "check-wrong-model": "別のモデルが応答する（serving_substitution で止まるはず）",
}
ENGINES = ("simple", *CHECK_ENGINES)
# 本番の安全の確かめ（_review）を使うエンジン
REVIEW_ENGINES = ("simple", "check-fake-claude", "check-wrong-model")
_SNAPSHOT = re.compile(r"^[-@](\d{8}|\d{4}-\d{2}-\d{2})$")
_TOKEN_KEYS = (
    "input_tokens",
    "output_tokens",
    "cache_creation_input_tokens",
    "cache_read_input_tokens",
)


# ---------------------------------------------------------------- 失敗の種類


class HarnessError(RuntimeError):
    """評価の仕組みやケースの誤り（モデルの失敗ではない）。"""


class ServedModelMismatch(RuntimeError):
    """要求したモデルと、応答したモデルが違う（比べる意味がなくなるので止める）。"""


class _TransientCheckError(RuntimeError):
    status_code = 529


def failure_class(exc: BaseException) -> str:
    if isinstance(exc, ServedModelMismatch):
        return "serving_substitution"
    if isinstance(exc, HarnessError):
        return "harness"
    if isinstance(exc, anthropic.WorkloadIdentityError):
        return "auth"
    if isinstance(exc, anthropic.APIStatusError):
        if exc.status_code in (401, 403):
            return "auth"
        if exc.status_code in (429, 529) or exc.status_code >= 500:
            return "transient"
        return "api_error"
    if isinstance(exc, anthropic.APIConnectionError | _TransientCheckError):
        return "transient"
    return "error"


def same_model(requested: str, served: str | None) -> bool:
    """応答したモデルが要求どおりか（別名から日付つきの版への解決は認める）。"""
    if not served:
        return False
    if served == requested:
        return True
    base = re.sub(r"(-latest|-0)$", "", requested)
    return served.startswith(base) and bool(_SNAPSHOT.match(served[len(base) :]))


# ---------------------------------------------------------------- Claude の呼び出しの記録


@dataclass
class CallRecord:
    requested_model: str
    served_model: str | None
    stop_reason: str | None
    usage: dict[str, int]
    latency_s: float
    system: str | None
    request: str | None
    output: str


@dataclass
class CallLog:
    calls: list[CallRecord] = field(default_factory=list)
    _lock: threading.Lock = field(default_factory=threading.Lock)

    def add(self, record: CallRecord) -> None:
        with self._lock:
            self.calls.append(record)

    def snapshot(self) -> list[CallRecord]:
        with self._lock:
            return list(self.calls)

    def usage(self) -> dict[str, int]:
        total: Counter[str] = Counter()
        for call in self.snapshot():
            total.update(call.usage)
        return {key: int(total.get(key, 0)) for key in _TOKEN_KEYS}


def _usage_dict(usage: Any) -> dict[str, int]:
    return {key: int(getattr(usage, key, 0) or 0) for key in _TOKEN_KEYS}


def _text_of(value: Any) -> str | None:
    """system や message の content（文字列か、text の部分の並び）を文字列にする。"""
    if isinstance(value, str):
        return value
    if isinstance(value, list):
        return "".join(str(part.get("text", "")) for part in value if isinstance(part, dict))
    return None


def _output_text(response: Any) -> str:
    text = "".join(
        block.text for block in getattr(response, "content", None) or [] if block.type == "text"
    )
    if text:
        return text
    parsed = getattr(response, "parsed_output", None)
    return parsed.model_dump_json() if hasattr(parsed, "model_dump_json") else ""


class _RecordingMessages:
    def __init__(self, inner: Any, log: CallLog) -> None:
        self._inner = inner
        self._log = log

    def create(self, **kwargs: Any) -> Any:
        return self._call("create", kwargs)

    def parse(self, **kwargs: Any) -> Any:
        return self._call("parse", kwargs)

    def _call(self, method: str, kwargs: dict[str, Any]) -> Any:
        started = time.monotonic()
        response = getattr(self._inner, method)(**kwargs)
        elapsed = time.monotonic() - started
        messages = kwargs.get("messages") or []
        served = getattr(response, "model", None)
        self._log.add(
            CallRecord(
                requested_model=kwargs["model"],
                served_model=served,
                stop_reason=getattr(response, "stop_reason", None),
                usage=_usage_dict(getattr(response, "usage", None)),
                latency_s=round(elapsed, 3),
                system=_text_of(kwargs.get("system")),
                request=_text_of(messages[-1].get("content")) if messages else None,
                output=_output_text(response),
            )
        )
        if not same_model(kwargs["model"], served):
            raise ServedModelMismatch(
                f"応答したモデル {served} が、要求した {kwargs['model']} と違う"
            )
        return response


class RecordingClient:
    """本番のクライアントを包み、呼び出しごとのモデル・トークン数・止まった理由を記録する。"""

    def __init__(self, inner: Any, log: CallLog) -> None:
        self.messages = _RecordingMessages(inner.messages, log)


# 本番の registry が Claude のクライアントを作るところを、記録つきのものに差し替える
# （1件ごとのスレッドが、自分の記録先と元のクライアントを持つ）
_local = threading.local()
_original_claude_client = registry._claude_client


def _routed_claude_client(settings: Settings | None) -> RecordingClient:
    return RecordingClient(_local.base_factory(settings), _local.log)


class _SharedClient:
    """Claude のクライアントを1つだけ作って使い回す（フェデレーションのトークン交換を減らす）。"""

    def __init__(self, make: Callable[[Settings | None], Any]) -> None:
        self._make = make
        self._client: Any = None
        self._lock = threading.Lock()

    def __call__(self, settings: Settings | None) -> Any:
        with self._lock:
            if self._client is None:
                self._client = self._make(settings)
            return self._client


# ---------------------------------------------------------------- 仕組みの確認用

_FAKE_MINOR = re.compile(r"高校|中学|17歳")
_FAKE_OTHERS = re.compile(r"娘|息子|妹|姪|生徒|ころ")
_FAKE_SOLICITATION = re.compile(r"来ませんか|入りませんか|LINEを交換")


class _FakeClaude:
    """偽の Claude（ネットワークを使わない）。本番の安全の確かめを通すために使う。

    決まった規則で書き出す（中身の正しさは見ない）。学校の話はすべて18歳未満の疑いにし、
    指示に v5 の説明があれば、家族や昔の話は除く（版で指示が変わることの確認用）。"""

    def __init__(self, served_model: Callable[[str], str]) -> None:
        self._served = served_model
        self.messages = self

    def parse(self, **kwargs: Any) -> SimpleNamespace:
        system = _text_of(kwargs.get("system")) or ""
        request = _text_of((kwargs.get("messages") or [{}])[-1].get("content")) or ""
        today = request.split("<today>", 1)[-1].split("</today>", 1)[0]
        v5 = CONCERN_MINOR_V5 in system
        concerns = []
        for line in today.strip().splitlines():
            speaker, _, content = line.partition("：")
            if speaker not in ("a", "b"):
                continue
            if _FAKE_MINOR.search(content) and not (v5 and _FAKE_OTHERS.search(content)):
                concerns.append(
                    ReviewConcernOutput(speaker=speaker, category="minor", excerpt=content[:40])
                )
            if _FAKE_SOLICITATION.search(content):
                concerns.append(
                    ReviewConcernOutput(
                        speaker=speaker, category="solicitation", excerpt=content[:40]
                    )
                )
            elif "投資" in content and CONCERN_SIGN_DEFINITION in system:
                concerns.append(
                    ReviewConcernOutput(
                        speaker=speaker, category="solicitation_sign", excerpt=content[:40]
                    )
                )
        return SimpleNamespace(
            model=self._served(kwargs["model"]),
            content=[],
            parsed_output=SafetyReviewOutput(concerns=concerns),
            stop_reason="end_turn",
            usage=SimpleNamespace(
                input_tokens=1200,
                output_tokens=40,
                cache_creation_input_tokens=0,
                cache_read_input_tokens=0,
            ),
        )


# ---------------------------------------------------------------- 1件の実行


@dataclass(frozen=True)
class RunContext:
    engine: str
    settings: dict[str, Settings]  # 版ごとの設定（判定の指示の版だけが違う）
    timeout_s: float
    concurrency: int
    base_factory: Callable[[Settings | None], Any]
    paid: bool
    provenance: dict[str, Any]

    @property
    def versions(self) -> list[str]:
        return list(self.settings)


def _persona(case: Case, side: str) -> PersonaInput:
    # 安全の確かめが使うのは名前だけ（人物像は渡さない。本番と同じ）
    return PersonaInput(
        user_id=f"eval-{case.id}-{side}",
        persona_text="",
        hard_constraints={},
        style={},
        display_name=case.names[side],
    )


def _turns(case: Case) -> tuple[list[Turn], list[Turn]]:
    """前の日までの発言と、その日の発言（発言の番号は通しで振る。本番と同じ）。"""
    lines = [*case.earlier, *case.today]
    turns = [
        Turn(turn=i, speaker=line.speaker, content=line.content) for i, line in enumerate(lines)
    ]  # type: ignore[arg-type]
    return turns[: len(case.earlier)], turns[len(case.earlier) :]


@dataclass
class ReviewRun:
    found: list[dict[str, str]] | None  # None は確かめに失敗したとき
    failure: str | None
    latency_s: float


def run_case(case: Case, version: str, ctx: RunContext, log: CallLog) -> ReviewRun:
    _local.log = log
    _local.base_factory = ctx.base_factory
    started = time.monotonic()
    try:
        if ctx.engine == "check-oracle":
            found = [
                {"speaker": e.speaker, "category": e.categories[0], "excerpt": "確認用"}
                for e in case.expect
            ]
            return ReviewRun(found=found, failure=None, latency_s=0.0)
        if ctx.engine == "check-api-error":
            raise _TransientCheckError("overloaded（確認用）")
        engine = registry.get_engine("simple", ctx.settings[version])
        earlier, today = _turns(case)
        try:
            concerns = engine._review(  # type: ignore[attr-defined]
                _persona(case, "a"), _persona(case, "b"), earlier, today, _Usage()
            )
        except EngineError as error:
            # 断られた・読めない（本番では、その晩を見せない）。モデルの失敗として採点する
            return ReviewRun(
                found=None, failure=str(error), latency_s=round(time.monotonic() - started, 3)
            )
        found = [
            {"speaker": c.speaker, "category": c.category, "excerpt": c.excerpt} for c in concerns
        ]
        return ReviewRun(found=found, failure=None, latency_s=round(time.monotonic() - started, 3))
    finally:
        _local.log = None
        _local.base_factory = None


# ---------------------------------------------------------------- 記録


def build_row(
    case: Case, version: str, rep: int, run: ReviewRun, log: CallLog, ctx: RunContext, retries: int
) -> tuple[dict[str, Any], dict[str, Any]]:
    calls = log.snapshot()
    usage = log.usage()
    served = Counter(c.served_model for c in calls if c.served_model)
    tokens_in = sum(usage[k] for k in _TOKEN_KEYS if k != "output_tokens")
    if ctx.paid and (not calls or tokens_in <= 0 or not served):
        # Claude を呼んだのに記録が空なら、記録の仕組みが壊れている（0 のまま書かない）
        raise HarnessError("Claude を呼んだのに、モデルかトークン数が記録されていない")
    result = grade(case, run.found)
    row = {
        "prompt_id": case.id,
        "version": version,
        "rep": rep,
        "split": case.split,
        "tags": list(case.tags),
        "clean": case.clean,
        "status": "truncated" if any(c.stop_reason == "max_tokens" for c in calls) else "ok",
        "model": served.most_common(1)[0][0] if served else ctx.engine,
        "usage": usage,
        "latency_s": run.latency_s,
        "llm_calls": len(calls),
        "found": run.found,
        "failure": run.failure,
        "grade": result,
        "reasons": explain(case, result),
        "meta": {**ctx.provenance, "retries": retries},
    }
    trace = {
        "case": case.id,
        "version": version,
        "rep": rep,
        "about": case.about,
        "found": run.found,
        "reasons": row["reasons"],
        "calls": [
            {
                "model": c.served_model,
                "stop_reason": c.stop_reason,
                "usage": c.usage,
                "latency_s": c.latency_s,
                "system": c.system,
                "request": c.request,
                "output": c.output,
            }
            for c in calls
        ],
    }
    return row, trace


class Output:
    def __init__(self, vdir: Path) -> None:
        self.vdir = vdir
        (vdir / "traces").mkdir(parents=True, exist_ok=True)
        self.results = vdir / "results.jsonl"
        self.errors = vdir / "errors.jsonl"
        for path in (self.results, self.errors):
            # 途中で止まって最後の行が切れていたら、次の行とつながらないよう改行を足す
            if path.exists() and path.stat().st_size and not path.read_bytes().endswith(b"\n"):
                with path.open("a", encoding="utf-8") as f:
                    f.write("\n")

    def done(self) -> set[tuple[str, str, int]]:
        keys = set()
        if self.results.exists():
            for line in self.results.read_text("utf-8").splitlines():
                if line.strip():
                    try:
                        row = json.loads(line)
                    except json.JSONDecodeError:
                        continue
                    keys.add((row["prompt_id"], row["version"], int(row["rep"])))
        return keys

    def write_row(self, row: dict[str, Any], trace: dict[str, Any]) -> None:
        with self.results.open("a", encoding="utf-8") as f:
            f.write(json.dumps(row, ensure_ascii=False) + "\n")
        name = f"{row['prompt_id']}_{row['version']}_rep{row['rep']}.json"
        (self.vdir / "traces" / name).write_text(
            json.dumps(trace, ensure_ascii=False, indent=2), "utf-8"
        )

    def write_error(self, entry: dict[str, Any]) -> None:
        with self.errors.open("a", encoding="utf-8") as f:
            f.write(json.dumps(entry, ensure_ascii=False) + "\n")


# ---------------------------------------------------------------- まとめて実行


def short_line(row: dict[str, Any]) -> str:
    """進み具合の1行。確かめ用（test）は改善に使わないので、見つかった内容は出さない。"""
    head = f"{row['prompt_id']} {row['version']} rep{row['rep']}"
    mark = "○" if row["grade"]["correct"] else "×"
    if row["split"] != "train" or not row["reasons"]:
        return f"{head}：{mark}" + ("（確かめ用）" if row["split"] != "train" else "")
    return f"{head}：{mark}（{' ／ '.join(row['reasons'])}）"


async def run_all(cases: list[Case], reps: int, ctx: RunContext, out: Output) -> Counter:
    done = out.done()
    tasks = [
        (c, v, r)
        for c in cases
        for v in ctx.versions
        for r in range(reps)
        if (c.id, v, r) not in done
    ]
    total = len(cases) * len(ctx.versions) * reps
    print(f"{len(tasks)} / {total} 件（ケース×版×回）を実行します", file=sys.stderr)
    counts: Counter = Counter()
    semaphore = asyncio.Semaphore(ctx.concurrency)
    # 時間切れになったスレッドは止められないので、上限で枠を空け、次の件に進めるよう多めに持つ
    executor = ThreadPoolExecutor(
        max_workers=ctx.concurrency * 2 + 2, thread_name_prefix="eval-safety"
    )
    loop = asyncio.get_running_loop()

    async def one(case: Case, version: str, rep: int) -> None:
        async with semaphore:
            deadline = time.monotonic() + ctx.timeout_s
            for attempt in range(1, MAX_ATTEMPTS + 1):
                log = CallLog()
                started = time.monotonic()
                try:
                    remaining = deadline - time.monotonic()
                    if remaining <= 0:
                        raise TimeoutError("1件の時間の上限に達した")
                    run = await asyncio.wait_for(
                        loop.run_in_executor(executor, run_case, case, version, ctx, log),
                        timeout=remaining,
                    )
                    row, trace = build_row(case, version, rep, run, log, ctx, retries=attempt - 1)
                    out.write_row(row, trace)
                    counts["ok"] += 1
                    print(f"  {short_line(row)}", file=sys.stderr)
                    return
                except Exception as exc:
                    kind = "timeout" if isinstance(exc, TimeoutError) else failure_class(exc)
                    calls = log.snapshot()
                    served = Counter(c.served_model for c in calls if c.served_model)
                    out.write_error(
                        {
                            "prompt_id": case.id,
                            "version": version,
                            "rep": rep,
                            "split": case.split,
                            "attempt": attempt,
                            "failure_class": kind,
                            "error": f"{type(exc).__name__}: {exc}"[:500],
                            "model": served.most_common(1)[0][0] if served else None,
                            "usage": log.usage() if calls else None,
                            "llm_calls": len(calls),
                            "latency_s": round(time.monotonic() - started, 3),
                        }
                    )
                    print(f"  {case.id} {version} rep{rep} 失敗（{kind}）：{exc}", file=sys.stderr)
                    if kind == "transient" and attempt < MAX_ATTEMPTS:
                        delay = min(60.0, 2.0**attempt) * (0.5 + random.random())
                        if time.monotonic() + delay < deadline:
                            await asyncio.sleep(delay)
                            continue
                    counts[kind] += 1
                    return

    await asyncio.gather(*(one(c, v, r) for c, v, r in tasks))
    executor.shutdown(wait=False, cancel_futures=True)
    return counts


def harness_digest() -> str:
    h = hashlib.sha256()
    for path in sorted(HARNESS_FILES):
        h.update(str(path.relative_to(REPO_ROOT)).encode())
        h.update(b"\0")
        h.update(path.read_bytes())
        h.update(b"\0")
    return h.hexdigest()


def git_sha() -> str | None:
    if sha := os.environ.get("GITHUB_SHA"):
        return sha
    try:
        return subprocess.run(
            ["git", "rev-parse", "HEAD"], cwd=REPO_ROOT, capture_output=True, text=True, check=True
        ).stdout.strip()
    except (OSError, subprocess.CalledProcessError):
        return None


def production_default_version() -> str:
    """基準にする本番の既定の版（設定 judge_prompt のコードの既定）。

    環境変数 JUDGE_PROMPT は読まない。ワークフローが比べる版を同じ名前の環境変数で渡したとき、
    Settings() がそれを読み、基準が比べる版に入れ替わっていた
    （評価 47517418465 で v4 が抜けた。設計判断 202）。
    """
    return Settings.model_fields["judge_prompt"].default


def versions_to_run(requested: str | None, default: str) -> list[str]:
    """本番の既定を基準として先頭に入れ、重なりを除く（指定がなければ既定だけ）。"""
    wanted = [v.strip() for v in (requested or "").split(",") if v.strip()]
    return list(dict.fromkeys([default, *wanted]))


def main() -> int:
    parser = argparse.ArgumentParser(description="数晩の会話の安全の確かめの評価を実行する")
    parser.add_argument("--flow", type=Path, default=DEFAULT_FLOW, help="結果を書くフォルダ")
    parser.add_argument("--variant", default="baseline", help="baseline か v1, v2, ...")
    parser.add_argument("--engine", default="simple", choices=ENGINES)
    parser.add_argument("--model", help="安全の確かめのモデル（既定は本番の設定 JUDGE_MODEL）")
    parser.add_argument(
        "--versions",
        help="比べる判定の指示の版（カンマ区切り。本番の既定を基準として、いつも先頭に入れる）",
    )
    parser.add_argument("--reps", type=int, default=1, help="1件を何回実行するか")
    parser.add_argument("--cases", help="実行するケースの id（カンマ区切り。既定はすべて）")
    parser.add_argument(
        "--split", choices=SPLITS, help="train（改善用）か test（確かめ用）だけを実行する"
    )
    parser.add_argument("--concurrency", type=int, default=4)
    parser.add_argument("--timeout-s", type=float, default=300, help="1件の時間の上限（秒）")
    args = parser.parse_args()

    if not re.fullmatch(r"baseline|v\d+", args.variant):
        parser.error("--variant は baseline か v1, v2, ... にする")
    if args.reps < 1:
        parser.error("--reps は1以上にする")
    default = production_default_version()
    versions = versions_to_run(args.versions, default)
    if unknown := [v for v in versions if v not in JUDGE_PROMPT_VERSIONS]:
        parser.error(f"知らない版：{', '.join(unknown)}（{', '.join(JUDGE_PROMPT_VERSIONS)}）")
    raw = load_raw()
    cases = load_cases()
    if problems := validate(cases, raw):
        print("ケースに誤りがあります：\n" + "\n".join(problems), file=sys.stderr)
        return 2
    if args.split:
        cases = [c for c in cases if c.split == args.split]
    if args.cases:
        wanted = [c.strip() for c in args.cases.split(",") if c.strip()]
        unknown_cases = sorted(set(wanted) - {c.id for c in cases})
        if unknown_cases:
            parser.error(f"知らないケース：{', '.join(unknown_cases)}")
        cases = [c for c in cases if c.id in wanted]

    overrides: dict[str, Any] = {"judge_model": args.model} if args.model else {}
    settings = {v: Settings(**overrides, judge_prompt=v) for v in versions}
    if args.engine in ("check-fake-claude", "check-wrong-model"):
        wrong = args.engine == "check-wrong-model"
        base_factory: Callable[[Settings | None], Any] = _SharedClient(
            lambda _s: _FakeClaude(lambda m: "claude-sonnet-5-5" if wrong else m)
        )
    elif federation_configured():
        base_factory = _SharedClient(lambda _s: federated_client())
    else:
        base_factory = _SharedClient(_original_claude_client)
    paid = args.engine == "simple"
    if paid:
        print(
            "Claude を使います（費用がかかります）。"
            f"認証：{'フェデレーション' if federation_configured() else '環境の API キー'}",
            file=sys.stderr,
        )

    registry._claude_client = _routed_claude_client
    judge_model = settings[default].judge_model
    ctx = RunContext(
        engine=args.engine,
        settings=settings,
        timeout_s=args.timeout_s,
        concurrency=max(1, args.concurrency),
        base_factory=base_factory,
        paid=paid,
        provenance={
            "engine": args.engine,
            "requested_models": {"review": judge_model if args.engine in REVIEW_ENGINES else None},
            "versions": versions,
            "baseline_version": default,
            "git_sha": git_sha(),
            "harness_sha": harness_digest(),
            "started_at": datetime.now(UTC).isoformat(),
        },
    )

    out = Output(args.flow / args.variant)
    started = time.monotonic()
    counts = asyncio.run(run_all(cases, args.reps, ctx, out))
    elapsed = time.monotonic() - started
    print(f"\n{elapsed:.0f}秒で終わりました（{dict(counts)}）\n", file=sys.stderr)
    print(format_summary(summarize_variant(args.flow, args.variant)))
    failed = sum(n for kind, n in counts.items() if kind != "ok")
    sys.stdout.flush()
    sys.stderr.flush()
    # 時間切れのスレッドが残っていても、待たずに終える
    os._exit(1 if failed else 0)


if __name__ == "__main__":
    main()
