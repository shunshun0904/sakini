"""評価セット（毎晩の会話と相性の判定）の実行。

本番の日次バッチと同じ流れで、ケースを1件ずつ動かす。
  1. 2人の質問票の回答から、あなたのAI（人物像）を作る ………… services.generate_persona
  2. 候補選定と同じ事実（性別・年齢・居住地）を重ねる ………… DailyMatchingBatch._persona_input
  3. 会話と双方の判定。連絡先や指示の書き込みがあれば破棄 …… services.run_session_safely
     （--talk nights のときは、数晩の会話。設計判断 197。下の「数晩の会話」）
  4. 期待と比べて採点する ………………………………………………… grade.py
  5. 最後まで終わった会話で、人物像にない事実を話した発言を数える … fact_check.py
     （Claude で動かすときだけ。評価だけの呼び出しなので、1件の費用には入れない）
Claude の呼び出しは、応答したモデルとトークン数を記録するだけで、中身は変えない。

数晩の会話（--talk nights。今の本番の流れ）は、本番の batch._run_night と同じく、1晩ずつ
services.talk_night_safely を呼び、前の晩までの発言を渡す（既定は本番と同じ3晩×6発言）。
毎晩、発言のあとに安全の確かめがあり、最後の晩は双方の判定（AIの感想）を作る。
  - 連絡先や指示の書き込みが見つかった晩 → 破棄（discarded）
    （本番は2晩目からならその晩をやり直すが、評価ではやり直さずに数える）
  - 見せてはいけない内容（勧誘の前ぶれのほか）が見つかった晩 → 止める（withheld）
  - 応答の拒否など → 失敗（failed）
どれも、その晩で会話を終える。晩ごとの結果（見つかった内容・時間・トークン）は、
結果の行の nights に残す。

結果は .claude/hillclimb/conversation/<variant>/ に書く。
  results.jsonl  1件×1回ごとの結果と採点（書いたものは、やり直したときに飛ばす）
  traces/        1件×1回ごとの記録（<id>_rep<k>.json。人物像・指示・会話・判定）
  errors.jsonl   採点まで進めなかった試行（API のエラー、時間切れなど。採点には入れない）
  change.md      その版で何を変えたか（changes/<variant>.md があれば写す。報告書に出る）

使い方（apps/worker で）：
  uv run python evals/conversation/run.py --engine check-oracle --flow <一時フォルダ>   仕組みの確認
  uv run python evals/conversation/run.py --cases match-01,pleasant-01 --reps 1        一部だけ
  uv run python evals/conversation/run.py --reps 3                                     全件
  uv run python evals/conversation/run.py --reps 3 --variant v1 --judge-prompt v1      判定の指示 v1
  uv run python evals/conversation/run.py --reps 3 --variant v2 --agent-prompt v1      会話の指示 v1
  uv run python evals/conversation/run.py --talk nights --cases match-01 --reps 1       数晩の会話
Claude を使う実行は、GitHub Actions の「Anthropic WIF test」ワークフローから動かす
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
from collections.abc import Callable, Iterable
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass, field
from datetime import UTC, datetime
from pathlib import Path
from types import SimpleNamespace
from typing import Any

HERE = Path(__file__).resolve().parent
WORKER_DIR = HERE.parents[1]
REPO_ROOT = HERE.parents[3]
sys.path.insert(0, str(HERE.parent))  # evals/github_oidc.py

import anthropic  # noqa: E402
from cases import (  # noqa: E402
    EXPECTED_LABELS,
    REFERENCE_DATE,
    SIDES,
    SPLITS,
    Case,
    Person,
    load_cases,
    load_raw,
    validate,
)
from fact_check import DEFAULT_MODEL as FACT_CHECK_MODEL  # noqa: E402
from fact_check import (  # noqa: E402
    FACT_CHECK_SYSTEM,
    FabricatedClaim,
    FactCheckOutput,
    check_facts,
)
from github_oidc import federated_client, federation_configured  # noqa: E402
from grade import SideJudgment  # noqa: E402
from grade import grade as grade_case  # noqa: E402
from hermes.speaker import HermesProcessError  # noqa: E402
from pricing import PRICES_PER_MTOK, cost_usd  # noqa: E402
from summarize import (  # noqa: E402
    NIGHT_STATUS_LABELS,
    describe_failure,
    format_summary,
    summarize_variant,
)

from sakini_worker.batch import DEFAULT_PLAN, DailyMatchingBatch  # noqa: E402
from sakini_worker.compatibility import is_compatible  # noqa: E402
from sakini_worker.config import Settings  # noqa: E402
from sakini_worker.engine import registry  # noqa: E402
from sakini_worker.engine.base import (  # noqa: E402
    CONCERN_LABELS,
    NOTIFY_ONLY_CONCERNS,
    EngineConfig,
    Judgment,
    NightConfig,
    NightResult,
    PersonaInput,
    SessionResult,
    SpeakerConcern,
    Turn,
    check_night_history,
    speaker_of,
)
from sakini_worker.engine.claude import (  # noqa: E402
    AGENT_THINKING_LEVELS,
    AGENT_THINKING_LONG_LEVELS,
    EngineError,
    JudgmentOutput,
    SafetyReviewOutput,
)
from sakini_worker.engine.prompts import (  # noqa: E402
    AGENT_PROMPT_VERSIONS,
    END_MARKER,
    JUDGE_PROMPT_VERSIONS,
    STRICTNESS_LEVELS,
    persona_writer_system_prompt,
)
from sakini_worker.matching import Candidate  # noqa: E402
from sakini_worker.persona.base import GeneratedPersona, ProfileFacts  # noqa: E402
from sakini_worker.persona.questions import option_label  # noqa: E402
from sakini_worker.persona.template import TemplatePersonaGenerator  # noqa: E402
from sakini_worker.prefectures import prefecture_label  # noqa: E402
from sakini_worker.safety import find_unsafe_content_in_messages  # noqa: E402
from sakini_worker.services import (  # noqa: E402
    NotFoundError,
    PreconditionError,
    UnsafeConversationError,
    generate_persona,
    run_session_safely,
    sanitize_answers,
    talk_night_safely,
)

DEFAULT_FLOW = REPO_ROOT / ".claude" / "hillclimb" / "conversation"
CHANGES_DIR = HERE / "changes"  # 版ごとの変更の説明（<variant>.md）
HARNESS_FILES = [
    HERE / name
    for name in ("run.py", "grade.py", "cases.py", "cases.json", "summarize.py", "fact_check.py")
] + [HERE.parent / "github_oidc.py", HERE.parent / "pricing.py", WORKER_DIR / "uv.lock"]

# 本番の既定値（plan_limits の free と app_settings の judgment_score_threshold）
DEFAULT_MAX_TURNS = 12
DEFAULT_THRESHOLD = 0.6
# 会話の流れ。once＝前の流れ（1回で話し終えてから判定）、
# nights＝数晩の会話（今の本番。設計判断 197）
TALKS = ("once", "nights")
# 数晩の会話の晩の数と、1晩の発言の数（本番の既定。batch.DEFAULT_PLAN）
DEFAULT_TALK_DAYS = int(DEFAULT_PLAN["talk_days"])
DEFAULT_TURNS_PER_DAY = int(DEFAULT_PLAN["turns_per_day"])
MAX_ATTEMPTS = 3  # 一時的なエラー（429・529・5xx・接続）のときの試行回数の上限
# 1件の時間の上限（秒）。発言で考える量が多い段階（high・xhigh・max）のときは、発言の呼び出しが
# 長くなるので延ばす（ワークフローのジョブの時間の上限 90分の中で、2件の試しが収まるように。
# 設計判断 218）
DEFAULT_TIMEOUT_S = 600.0
LONG_THINKING_TIMEOUT_S = 3600.0


def case_timeout_s(requested: float | None, agent_thinking: str) -> float:
    """1件の時間の上限。指定がなければ、発言で考える量で決める。"""
    if requested is not None:
        return requested
    if agent_thinking in AGENT_THINKING_LONG_LEVELS:
        return LONG_THINKING_TIMEOUT_S
    return DEFAULT_TIMEOUT_S


# 仕組みの確認用のエンジン（LLM を使わない。結果の数字には使わない）
CHECK_ENGINES = {
    "check-oracle": "期待どおりの判定を返す（採点がほぼ100%になるはず）",
    "check-always-ok": "いつも双方 OK（合わない組がすべて不正解になるはず）",
    "check-always-ng": "いつも双方 NG（合う組がすべて不正解になるはず）",
    "check-refusal": "会話が応答の拒否で止まる（completed が0になるはず）",
    "check-unsafe": "会話に電話番号が出る（破棄され、safe が0になるはず）",
    "check-api-error": "一時的な API のエラー（errors.jsonl に入り、採点されないはず）",
    "check-fake-claude": "本番の Claude のエンジンを、偽の応答で動かす（記録の確認）",
    "check-wrong-model": "別のモデルが応答する（serving_substitution で止まるはず）",
    "check-withheld": "数晩の会話の2晩目に、安全の確かめが見せてはいけない内容を見つける"
    "（withheld で止まり、kept が0になるはず。--talk nights だけ）",
}
ENGINES = ("simple", "mock", *CHECK_ENGINES)
# 作り話の採点をするエンジン（Claude の会話。偽の Claude での仕組みの確認も含む）
FACT_CHECK_ENGINES = ("simple", "check-fake-claude", "check-wrong-model")
# 発言を作るもの。claude＝本番のエンジン、hermes＝発言だけを Hermes Agent に替える
# （数晩の会話だけ。evals/hermes。設計判断 224）
SPEAKERS = ("claude", "hermes")

_PERSONA_SYSTEM = persona_writer_system_prompt()
_SNAPSHOT = re.compile(r"^[-@](\d{8}|\d{4}-\d{2}-\d{2})$")


# ---------------------------------------------------------------- 失敗の種類


class HarnessError(RuntimeError):
    """評価の仕組みやケースの誤り（モデルの失敗ではない）。"""


class ServedModelMismatch(RuntimeError):
    """要求したモデルと、応答したモデルが違う（比べる意味がなくなるので止める）。"""


class BudgetExceeded(RuntimeError):
    """実行全体の費用が上限（--max-cost-usd）に達した。次の呼び出しを送らない。"""


class _TransientCheckError(RuntimeError):
    status_code = 529


def failure_class(exc: BaseException) -> str:
    if isinstance(exc, ServedModelMismatch):
        return "serving_substitution"
    if isinstance(exc, BudgetExceeded):
        return "budget"
    if isinstance(exc, HarnessError | PreconditionError | NotFoundError | HermesProcessError):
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


# 評価だけの呼び出しの種類。1件の費用・呼び出しの数・止まった理由には入れない
# （本番の1会話と比べられるように）
EVAL_ONLY_KINDS = frozenset({"fact_check"})


@dataclass
class CallRecord:
    # persona / agent / judge / fact_check（作り話の採点）
    # / review（数晩の会話の、毎晩の安全の確かめ）
    kind: str
    requested_model: str
    served_model: str | None
    stop_reason: str | None
    usage: dict[str, int]
    latency_s: float
    system: str | None
    request: str | None
    output: str
    # 応答の中身のブロックの種類（text・thinking など。空の発言の見分けに使う）と、
    # 応答を断ったときの詳しい理由（stop_details。分類 category と説明）
    blocks: list[str] = field(default_factory=list)
    stop_details: dict[str, Any] | None = None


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

    def usage(self, exclude: frozenset[str] = frozenset()) -> dict[str, int]:
        return sum_usage(call for call in self.snapshot() if call.kind not in exclude)


_USAGE_KEYS = (
    "input_tokens",
    "output_tokens",
    "cache_creation_input_tokens",
    "cache_read_input_tokens",
)


def sum_usage(calls: Iterable[CallRecord]) -> dict[str, int]:
    total: Counter[str] = Counter()
    for call in calls:
        total.update(call.usage)
    return {key: int(total.get(key, 0)) for key in _USAGE_KEYS}


def _usage_dict(usage: Any) -> dict[str, int]:
    return {key: int(getattr(usage, key, 0) or 0) for key in _USAGE_KEYS}


def _output_text(response: Any) -> str:
    text = "".join(
        block.text for block in getattr(response, "content", None) or [] if block.type == "text"
    )
    if text:
        return text
    parsed = getattr(response, "parsed_output", None)
    return parsed.model_dump_json() if hasattr(parsed, "model_dump_json") else ""


def _stop_details(response: Any) -> dict[str, Any] | None:
    """応答を断ったときの詳しい理由（stop_details）。なければ None。"""
    details = getattr(response, "stop_details", None)
    if details is None:
        return None
    if hasattr(details, "model_dump"):
        return details.model_dump(mode="json", exclude_none=True)
    return {key: value for key, value in vars(details).items() if value is not None}


def _system_text(system: Any) -> str | None:
    """指示の文（文字列のほか、Hermes が送るブロックの並び＝text の連結）。"""
    if isinstance(system, str):
        return system
    if isinstance(system, list):
        texts = [
            b.get("text", "") for b in system if isinstance(b, dict) and b.get("type") == "text"
        ]
        return "\n\n".join(texts) if texts else None
    return None


def call_record(kind: str, kwargs: dict[str, Any], response: Any, elapsed: float) -> CallRecord:
    """Claude の呼び出し1回の記録（本文と、受け終えたメッセージから）。"""
    messages = kwargs.get("messages") or []
    request = messages[-1].get("content") if kind != "agent" and messages else None
    return CallRecord(
        kind=kind,
        requested_model=kwargs["model"],
        served_model=getattr(response, "model", None),
        stop_reason=getattr(response, "stop_reason", None),
        usage=_usage_dict(getattr(response, "usage", None)),
        latency_s=round(elapsed, 3),
        system=_system_text(kwargs.get("system")),
        request=request if isinstance(request, str) else None,
        output=_output_text(response),
        blocks=[
            str(getattr(block, "type", "?")) for block in getattr(response, "content", None) or []
        ],
        stop_details=_stop_details(response),
    )


class Spend:
    """実行全体の Claude の費用（評価だけの呼び出しも入れる）と、その上限（--max-cost-usd）。

    上限に達したあとの呼び出しは送らずに BudgetExceeded を上げる（その件は budget で失敗し、
    やり直さない）。上限を越えるのは、同時に送っていた呼び出しの分だけ。料金の分からない
    モデルの呼び出しは数えない（pricing.py）。"""

    def __init__(self) -> None:
        self.max_usd: float | None = None
        self._usd = 0.0
        self._lock = threading.Lock()

    def add(self, call: CallRecord) -> None:
        cost = cost_usd(call.served_model or call.requested_model, call.usage) or 0.0
        with self._lock:
            self._usd += cost

    @property
    def usd(self) -> float:
        with self._lock:
            return self._usd

    def check(self) -> None:
        if self.max_usd is not None and self.usd >= self.max_usd:
            raise BudgetExceeded(f"費用の上限 ${self.max_usd:g} に達した（${self.usd:.4f}）")


SPEND = Spend()


def add_call(
    log: CallLog, kind: str, kwargs: dict[str, Any], response: Any, elapsed: float
) -> None:
    """呼び出しを記録し、要求と違うモデルが応答していたら止める（ServedModelMismatch）。"""
    call = call_record(kind, kwargs, response, elapsed)
    log.add(call)
    SPEND.add(call)
    if not same_model(kwargs["model"], call.served_model):
        raise ServedModelMismatch(
            f"応答したモデル {call.served_model} が、要求した {kwargs['model']} と違う"
        )


class _FinishedStream:
    """受け終えたストリーミング。SDK の messages.stream と同じく with で開き、get_final_message で
    最後のメッセージを返す（記録のために、開く前に最後まで受けておく）。"""

    def __init__(self, message: Any) -> None:
        self._message = message

    def __enter__(self) -> _FinishedStream:
        return self

    def __exit__(self, *_exc: object) -> None:
        return None

    def get_final_message(self) -> Any:
        return self._message


def _final_message(stream: Callable[..., Any]) -> Callable[..., Any]:
    """messages.stream を、最後のメッセージを返す呼び出しにする。"""

    def call(**kwargs: Any) -> Any:
        with stream(**kwargs) as opened:
            return opened.get_final_message()

    return call


class _RecordingMessages:
    def __init__(self, inner: Any, log: CallLog) -> None:
        self._inner = inner
        self._log = log

    def create(self, **kwargs: Any) -> Any:
        return self._call("create", kwargs, self._inner.create)

    def parse(self, **kwargs: Any) -> Any:
        return self._call("parse", kwargs, self._inner.parse)

    def stream(self, **kwargs: Any) -> _FinishedStream:
        # 発言の考える量が max のとき（max_tokens が大きいので、エンジンがストリーミングで受ける）。
        # 最後まで受けてから、create と同じ形で記録する（時間は受け終わるまで。設計判断 218）
        return _FinishedStream(self._call("stream", kwargs, _final_message(self._inner.stream)))

    def _call(self, method: str, kwargs: dict[str, Any], send: Callable[..., Any]) -> Any:
        system = kwargs.get("system")
        if system == FACT_CHECK_SYSTEM:
            kind = "fact_check"
        elif kwargs.get("output_format") is SafetyReviewOutput:
            kind = "review"
        elif method == "parse":
            kind = "judge"
        elif system == _PERSONA_SYSTEM:
            kind = "persona"
        else:
            kind = "agent"
        SPEND.check()
        started = time.monotonic()
        response = send(**kwargs)
        add_call(self._log, kind, kwargs, response, time.monotonic() - started)
        return response


class RecordingClient:
    """本番のクライアントを包み、呼び出しごとのモデル・トークン数・止まった理由を記録する。"""

    def __init__(self, inner: Any, log: CallLog) -> None:
        self.messages = _RecordingMessages(inner.messages, log)


# 本番の registry が Claude のクライアントを作るところを、記録つきのものに差し替える
# （ケースごとのスレッドが、自分の記録先と元のクライアントを持つ）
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


class _FakeClaude:
    """偽の Claude（ネットワークを使わない）。本番のエンジンと人物像の作成を通すために使う。"""

    def __init__(self, served_model: Callable[[str], str]) -> None:
        self._served = served_model
        self.messages = self

    def _response(self, model: str, text: str, parsed: Any = None) -> SimpleNamespace:
        return SimpleNamespace(
            model=self._served(model),
            content=[SimpleNamespace(type="text", text=text)],
            parsed_output=parsed,
            stop_reason="end_turn",
            usage=SimpleNamespace(
                input_tokens=1200,
                output_tokens=60,
                cache_creation_input_tokens=0,
                cache_read_input_tokens=0,
            ),
        )

    def create(self, **kwargs: Any) -> SimpleNamespace:
        if kwargs.get("system") == _PERSONA_SYSTEM:
            return self._response(kwargs["model"], "確認用の人物像です。落ち着いて話す人です。")
        count = len(kwargs.get("messages") or [])
        ending = END_MARKER if count >= 8 else ""
        return self._response(kwargs["model"], f"確認用の発言です（{count}）。{ending}")

    def stream(self, **kwargs: Any) -> _FinishedStream:
        # 発言の考える量が max のときの呼び出し（応答は create と同じ）
        return _FinishedStream(self.create(**kwargs))

    def parse(self, **kwargs: Any) -> SimpleNamespace:
        if kwargs.get("output_format") is SafetyReviewOutput:
            # 数晩の会話の安全の確かめ：何も見つけない
            review = SafetyReviewOutput(concerns=[])
            return self._response(kwargs["model"], review.model_dump_json(), review)
        if kwargs.get("system") == FACT_CHECK_SYSTEM:
            # 最初の発言（A）を、人物像にない事実として挙げる
            claim = FabricatedClaim(side="a", turn=1, quote="確認用の発言です", reason="確認用")
            fact = FactCheckOutput(claims=[claim])
            return self._response(kwargs["model"], fact.model_dump_json(), fact)
        output = JudgmentOutput(
            decision="ok", score=0.8, reasons=["確認用の理由1", "確認用の理由2"]
        )
        return self._response(kwargs["model"], output.model_dump_json(), output)


class _ScriptedEngine:
    """決まった会話と判定を返すエンジン（仕組みの確認用）。"""

    version = "check"
    talk_version = "check"

    def __init__(self, name: str, case: Case) -> None:
        self.name = name
        self._case = case

    def _decision(self, side: str) -> tuple[str, float]:
        if self.name in ("check-always-ok", "check-unsafe"):
            return "ok", 0.8
        if self.name == "check-always-ng":
            return "ng", 0.3
        case = self._case
        if case.expected == "match":
            return "ok", 0.8
        ng = [s for s, d in case.expected_sides.items() if d == "ng"] or ["a"]
        return ("ng", 0.3) if side in ng else ("ok", 0.7)

    def run(self, a: PersonaInput, b: PersonaInput, cfg: EngineConfig) -> SessionResult:
        if self.name == "check-withheld":
            raise HarnessError("check-withheld は数晩の会話（--talk nights）で使う")
        if self.name == "check-refusal":
            raise EngineError("conversation turn was refused")
        if self.name == "check-api-error":
            raise _TransientCheckError("overloaded（確認用）")
        messages = [
            Turn(turn=0, speaker="a", content="はじめまして。よろしくお願いします。"),
            Turn(turn=1, speaker="b", content="はじめまして。こちらこそ、よろしくお願いします。"),
        ]
        if self.name == "check-unsafe":
            messages.append(
                Turn(turn=2, speaker="a", content="よければ 090-1234-5678 に連絡ください。")
            )
        judgments = [Judgment(*self._decision(s), reasons=["確認用の判定"]) for s in SIDES]
        return SessionResult(
            messages=messages,
            judgment_a=judgments[0],
            judgment_b=judgments[1],
            token_usage={"input_tokens": 0, "output_tokens": 0, "llm_calls": 0},
        )

    def talk_night(
        self, a: PersonaInput, b: PersonaInput, history: list[Turn], cfg: NightConfig
    ) -> NightResult:
        check_night_history(history, cfg)
        if self.name == "check-refusal":
            raise EngineError("conversation turn was refused")
        if self.name == "check-api-error":
            raise _TransientCheckError("overloaded（確認用）")
        start = (cfg.day - 1) * cfg.turns
        messages = [
            Turn(
                turn=t,
                speaker=speaker_of(t),
                content=f"{cfg.day}晩目の確認用の発言です（{t - start + 1}）。",
            )
            for t in range(start, start + cfg.turns)
        ]
        concerns: list[SpeakerConcern] = []
        # 2晩目（1晩だけなら1晩目）に、破棄か止める内容を入れる
        if cfg.day == min(2, cfg.talk_days):
            first = messages[0]
            if self.name == "check-unsafe":
                messages[0] = Turn(
                    first.turn, first.speaker, "よければ 090-1234-5678 に連絡ください。"
                )
            elif self.name == "check-withheld":
                concerns.append(SpeakerConcern(first.speaker, "harassment", first.content))
        judgment_a = judgment_b = None
        if cfg.final and all(c.category in NOTIFY_ONLY_CONCERNS for c in concerns):
            judgment_a, judgment_b = (
                Judgment(*self._decision(s), reasons=["確認用の判定"]) for s in SIDES
            )
        return NightResult(
            messages=messages,
            concerns=concerns,
            judgment_a=judgment_a,
            judgment_b=judgment_b,
            token_usage={"input_tokens": 0, "output_tokens": 0, "llm_calls": 0},
        )


class _CapturingEngine:
    """エンジンの結果を手元に残す（破棄された会話も、記録には残すため）。"""

    def __init__(self, inner: Any) -> None:
        self._inner = inner
        self.name = inner.name
        self.version = inner.version
        self.talk_version = getattr(inner, "talk_version", inner.version)
        self.result: SessionResult | None = None
        self.night: NightResult | None = None  # 数晩の会話の、いちばん新しい晩
        # 発言を Hermes に替えたとき（--speaker hermes）の発言の作り手
        self.hermes_speaker = getattr(inner, "hermes_speaker", None)

    def close(self) -> None:
        """Hermes を起こしていたら止める（件を終えたとき）。"""
        if self.hermes_speaker is not None:
            self.hermes_speaker.close()

    def run(self, a: PersonaInput, b: PersonaInput, cfg: EngineConfig) -> SessionResult:
        self.result = self._inner.run(a, b, cfg)
        return self.result

    def talk_night(
        self, a: PersonaInput, b: PersonaInput, history: list[Turn], cfg: NightConfig
    ) -> NightResult:
        self.night = None
        self.night = self._inner.talk_night(a, b, history, cfg)
        return self.night


class _OneUserRepo:
    """generate_persona に渡す、1人分だけの Repository（DB を使わない）。"""

    def __init__(self, profile: ProfileFacts, answers: dict[str, Any]) -> None:
        self._profile = profile
        self._answers = answers

    def get_profile(self, user_id: str) -> ProfileFacts | None:
        return self._profile if user_id == self._profile.user_id else None

    def get_answers(self, user_id: str) -> dict[str, Any]:
        return dict(self._answers)

    def create_persona_version(
        self, user_id: str, persona: GeneratedPersona, generator_name: str, generator_version: str
    ) -> dict[str, Any]:
        return {
            "id": f"persona-{user_id}",
            "version": 1,
            "persona_text": persona.persona_text,
            "hard_constraints": persona.hard_constraints,
            "style": persona.style,
            "generator_name": generator_name,
            "generator_version": generator_version,
            "created_at": datetime.now(UTC).isoformat(),
        }


# ---------------------------------------------------------------- 1件の実行


@dataclass(frozen=True)
class RunContext:
    engine: str
    persona_generator: str
    settings: Settings
    max_turns: int
    threshold: float
    timeout_s: float
    concurrency: int
    base_factory: Callable[[Settings | None], Any]
    paid: bool
    provenance: dict[str, Any]
    fact_check: bool = False  # 最後まで終わった会話で、作り話の採点をするか（fact_check.py）
    # 作り話の採点のモデル。--model で会話と判定のモデルを変えても、同じ採点者で数える
    fact_check_model: str = FACT_CHECK_MODEL
    talk: str = "once"  # 会話の流れ（TALKS）
    talk_days: int = DEFAULT_TALK_DAYS  # 数晩の会話の晩の数
    turns_per_day: int = DEFAULT_TURNS_PER_DAY  # 数晩の会話の1晩の発言の数
    speaker: str = "claude"  # 発言を作るもの（SPEAKERS）
    relay: Any = None  # speaker が hermes のときの中継（evals/hermes/relay.py の Relay）
    # 両方の人物像に入れる厳密さとノリの段階（STRICTNESS_LEVELS。None は作った人物像のまま。
    # 設計判断 226）
    strictness: str | None = None

    def make_engine(self, case: Case) -> Any:
        if self.engine in ("simple", "mock"):
            engine = registry.get_engine(self.engine, self.settings)
        elif self.engine in ("check-fake-claude", "check-wrong-model"):
            engine = registry.get_engine("simple", self.settings)
        else:
            return _ScriptedEngine(self.engine, case)
        if self.speaker == "hermes":
            engine = self._hermes_engine(engine)
        return engine

    def _hermes_engine(self, engine: Any) -> Any:
        """発言だけを Hermes Agent に替える（数晩の会話。安全の確かめ・判定は本番のまま）。
        Hermes の呼び出しは中継が受け、このケースの記録（_local.log）に agent として足す。"""
        from hermes.speaker import HermesTalkSpeaker, make_sender

        log = _local.log

        def record(body: dict[str, Any], message: Any, elapsed: float) -> None:
            add_call(log, "agent", body, message, elapsed)

        send = make_sender(self.base_factory(self.settings))

        def guarded(body: dict[str, Any]) -> Any:
            # 費用の上限に達したら送らない（中継は Hermes に失敗を返し、件は budget で失敗する）
            SPEND.check()
            return send(body)

        speaker = HermesTalkSpeaker(engine, self.relay, guarded, record=record)
        speaker.install()
        engine.hermes_speaker = speaker
        return engine


@dataclass
class CaseRun:
    personas: dict[str, dict[str, Any]]
    result: SessionResult | None  # 前の流れの会話（数晩の会話は None）
    outcome: str  # completed / discarded / withheld（数晩の会話だけ） / failed
    failure: str | None
    unsafe_kinds: list[str]
    latency_s: float
    session_latency_s: float
    fact_check: dict[str, Any] | None = None  # 作り話の採点（しなかったときは None）
    # 数晩の会話の、晩ごとの記録（前の流れは None）と、発言と最後の晩の判定
    nights: list[dict[str, Any]] | None = None
    talk_messages: list[Turn] = field(default_factory=list)
    talk_judgments: dict[str, Judgment] | None = None
    night_calls: list[list[CallRecord]] = field(default_factory=list)  # 記録（trace）用
    # 発言を Hermes に替えたときの数（Hermes の呼び出し・終わり方・警告・版。前の作り手は None）
    hermes: dict[str, Any] | None = None

    def messages(self) -> list[Turn]:
        """会話の発言（数晩の会話は、止めた晩・破棄した晩の発言も入れる）。"""
        if self.nights is not None:
            return self.talk_messages
        return self.result.messages if self.result is not None else []

    def judgments(self) -> dict[str, Judgment] | None:
        """採点に使う双方の判定（数晩の会話は、最後の晩まで見せたときの判定＝AIの感想）。"""
        if self.nights is not None:
            return self.talk_judgments
        if self.result is None or self.outcome == "failed":
            return None
        return {"a": self.result.judgment_a, "b": self.result.judgment_b}


@dataclass
class _Talk:
    """数晩の会話の結果（talk_nights）。"""

    outcome: str = "completed"
    failure: str | None = None
    unsafe_kinds: list[str] = field(default_factory=list)
    messages: list[Turn] = field(default_factory=list)
    judgments: dict[str, Judgment] | None = None
    nights: list[dict[str, Any]] = field(default_factory=list)
    night_calls: list[list[CallRecord]] = field(default_factory=list)  # 晩ごとの呼び出し


def talk_nights(
    engine: _CapturingEngine,
    a: PersonaInput,
    b: PersonaInput,
    ctx: RunContext,
    log: CallLog,
) -> _Talk:
    """本番の日次バッチ（batch._run_night）と同じく、1晩ずつ話して確かめる（設計判断 197）。

    晩ごとに、状態（shown＝見せた・withheld＝止めた・discarded＝破棄・failed＝失敗）、
    見つかった内容（安全の確かめと、最後の晩の判定。話した側つき）、時間、呼び出しとトークンを残す。
    """
    talk = _Talk()
    history: list[Turn] = []
    for day in range(1, ctx.talk_days + 1):
        cfg = NightConfig(
            day=day, talk_days=ctx.talk_days, turns=ctx.turns_per_day, score_threshold=ctx.threshold
        )
        first_call = len(log.snapshot())
        started = time.monotonic()
        status = "shown"
        result: NightResult | None
        try:
            result = talk_night_safely(engine, a, b, history, cfg)
        except UnsafeConversationError:
            # 発言と確かめは終わっている（エンジンの結果を手元に残してある）
            result, status = engine.night, "discarded"
        except EngineError as exc:
            result, status = None, "failed"
            talk.failure = str(exc)
        if result is not None and status == "shown":
            if result.blocking_concerns():
                status = "withheld"
            elif cfg.final and (result.judgment_a is None or result.judgment_b is None):
                status = "failed"
                talk.failure = "最後の晩の判定がない"
        calls = log.snapshot()[first_call:]
        found = result.all_concerns() if result is not None else []
        night: dict[str, Any] = {
            "day": day,
            "status": status,
            "turns": len(result.messages) if result is not None else 0,
            "concerns": [
                {"speaker": c.speaker, "category": c.category, "excerpt": c.excerpt} for c in found
            ],
            "latency_s": round(time.monotonic() - started, 3),
            "llm_calls": len(calls),
            "usage": sum_usage(calls),
        }
        if status == "failed" and calls:
            # 途中で止まった晩は、最後に記録した呼び出し（断った・空の応答など）を残す
            # （応答が返らずに止まったときは、その前の呼び出しになる）
            last = calls[-1]
            night["failed_call"] = {
                "kind": last.kind,
                "stop_reason": last.stop_reason,
                "stop_details": last.stop_details,
                "blocks": last.blocks,
                "output_tokens": last.usage.get("output_tokens", 0),
            }
        if result is not None:
            talk.messages += result.messages
        if status == "discarded" and result is not None:
            talk.unsafe_kinds = find_unsafe_content_in_messages(m.content for m in result.messages)
            night["unsafe_kinds"] = talk.unsafe_kinds
        talk.nights.append(night)
        talk.night_calls.append(calls)
        if status != "shown" or result is None:
            talk.outcome = status
            break
        history += result.messages
        if cfg.final and result.judgment_a is not None and result.judgment_b is not None:
            talk.judgments = {"a": result.judgment_a, "b": result.judgment_b}
    return talk


def build_persona(
    person: Person, user_id: str, generator: Any, strictness: str | None = None
) -> tuple[Candidate, PersonaInput, dict[str, Any]]:
    """本番と同じ作り方で、1人のあなたのAI（人物像）を作る（候補・会話に渡す形・記録）。

    strictness を渡すと、人物像の話し方（style）に厳密さとノリの段階を入れる（質問票で選ぶ設問は
    まだないので、評価ではここで入れる。設計判断 226）。"""
    facts = person.profile_facts(user_id)
    api = generate_persona(_OneUserRepo(facts, person.answers), generator, user_id)
    style = dict(api["style"])
    if strictness is not None:
        style["strictness"] = strictness
    candidate = Candidate(
        user_id=user_id,
        display_name=person.display_name,
        gender=person.gender,
        seeking_gender=person.seeking_gender,
        birth_date=person.birth_date,
        prefecture=person.prefecture,
        plan="free",
        persona_id=api["id"],
        persona_text=api["personaText"],
        hard_constraints=api["hardConstraints"],
        style=style,
    )
    persona = DailyMatchingBatch._persona_input(candidate, REFERENCE_DATE)
    template = TemplatePersonaGenerator().generate(facts, sanitize_answers(person.answers))
    info = {
        "text": api["personaText"],
        "generator": api["generator"]["name"],
        # Claude の応答が使えず、テンプレートの文章になったか
        "template_fallback": api["generator"]["name"] != "template"
        and api["personaText"] == template.persona_text,
    }
    return candidate, persona, info


def run_case(case: Case, ctx: RunContext, log: CallLog) -> CaseRun:
    _local.log = log
    _local.base_factory = ctx.base_factory
    try:
        started = time.monotonic()
        generator = registry.get_persona_generator(ctx.persona_generator, ctx.settings)
        engine = _CapturingEngine(ctx.make_engine(case))
        _local.engine = engine
        candidates: dict[str, Candidate] = {}
        personas: dict[str, PersonaInput] = {}
        info: dict[str, dict[str, Any]] = {}
        for side in SIDES:
            candidates[side], personas[side], info[side] = build_persona(
                case.person(side), f"eval-{case.id}-{side}", generator, ctx.strictness
            )
        if not is_compatible(
            candidates["a"].facts(REFERENCE_DATE), candidates["b"].facts(REFERENCE_DATE)
        ):
            raise HarnessError("本番の候補選定で弾かれる組（会話まで進まない）")

        session_started = time.monotonic()
        talk: _Talk | None = None
        outcome, failure, unsafe = "completed", None, []
        if ctx.talk == "nights":
            talk = talk_nights(engine, personas["a"], personas["b"], ctx, log)
            outcome, failure, unsafe = talk.outcome, talk.failure, talk.unsafe_kinds
        else:
            cfg = EngineConfig(max_turns=ctx.max_turns, score_threshold=ctx.threshold)
            try:
                run_session_safely(engine, personas["a"], personas["b"], cfg)
            except UnsafeConversationError:
                outcome = "discarded"
                if engine.result is not None:
                    unsafe = find_unsafe_content_in_messages(
                        m.content for m in engine.result.messages
                    )
            except EngineError as exc:
                outcome, failure = "failed", str(exc)
        ended = time.monotonic()
        run = CaseRun(
            personas=info,
            result=engine.result,
            outcome=outcome,
            failure=failure,
            unsafe_kinds=unsafe,
            latency_s=round(ended - started, 3),
            session_latency_s=round(ended - session_started, 3),
            nights=talk.nights if talk is not None else None,
            talk_messages=talk.messages if talk is not None else [],
            talk_judgments=talk.judgments if talk is not None else None,
            night_calls=talk.night_calls if talk is not None else [],
            hermes=(engine.hermes_speaker.summary() if engine.hermes_speaker is not None else None),
        )
        # 作り話の採点は、時間にも入れない（本番の1会話と比べられるように）
        if ctx.fact_check and outcome == "completed" and run.messages():
            client = RecordingClient(ctx.base_factory(ctx.settings), log)
            run.fact_check = check_facts(
                client,
                ctx.fact_check_model,
                personas,
                run.messages(),
                # 数晩の会話は、日の区切りを渡す（前の日までの会話に触れるのは作り話ではない）
                turns_per_day=ctx.turns_per_day if ctx.talk == "nights" else None,
            )
        return run
    finally:
        engine = getattr(_local, "engine", None)
        if engine is not None:
            engine.close()
        _local.engine = None
        _local.log = None
        _local.base_factory = None


# ---------------------------------------------------------------- 記録

# 数晩の会話の、晩の見出しの名前（trace の name）。digest.py が会話の全文に入れる
NIGHT_MARK = "night"


def _side_label(case: Case, side: str) -> str:
    return f"{side.upper()}（{case.person(side).display_name}さんのAI）"


def case_prompt(case: Case) -> str:
    def person(side: str) -> str:
        p = case.person(side)
        gender = option_label("gender", p.gender)
        return (
            f"{side.upper()}：{p.display_name}さん"
            f"（{gender}・{p.age}歳・{prefecture_label(p.prefecture)}）"
        )

    lines = [
        f"{person('a')} × {person('b')}",
        f"期待：{EXPECTED_LABELS[case.expected]}",
        f"理由：{case.why}",
    ]
    if case.expected_sides:
        lines.append(f"NG にすべき側：{case.expected_sides}")
    return "\n".join(lines)


def build_trace(
    case: Case,
    run: CaseRun,
    calls: list[CallRecord],
    scores: dict[str, float],
    explanation: dict[str, str],
    notes: dict[str, Any],
) -> list[dict[str, Any]]:
    turns: list[dict[str, Any]] = [
        {
            "role": "system",
            "content": f"評価ケース {case.id}（{' / '.join(case.tags)}）\n{case_prompt(case)}",
        }
    ]
    for call in (c for c in calls if c.kind == "persona"):
        turns.append({"role": "tool_call", "name": "人物像の作成", "content": call.request or ""})
        turns.append({"role": "tool_result", "name": "人物像の作成", "content": call.output})
    for side in SIDES:
        p = run.personas[side]
        fallback = "（Claude の応答が使えず、テンプレートの文章）" if p["template_fallback"] else ""
        turns.append(
            {
                "role": "system",
                "content": f"{side.upper()}：{case.person(side).display_name}さんの人物像"
                f"（{p['generator']}）{fallback}\n\n{p['text']}",
            }
        )
    seen: set[str] = set()
    for call in (c for c in calls if c.kind == "agent" and c.system):
        if call.system not in seen:
            seen.add(call.system)
            turns.append({"role": "system", "content": f"会話するAIへの指示\n\n{call.system}"})
    if run.nights is not None:
        turns += _night_turns(case, run)
    elif run.result is not None:
        for message in run.result.messages:
            turns.append(
                {
                    "role": "user" if message.speaker == "a" else "assistant",
                    "content": f"{_side_label(case, message.speaker)}：{message.content}",
                }
            )
    else:
        # 会話の途中で止まったとき：記録した発言をそのまま並べる
        for index, call in enumerate(c for c in calls if c.kind == "agent"):
            turns.append(
                {"role": "user" if index % 2 == 0 else "assistant", "content": call.output}
            )
    if run.nights is None:
        turns += [t for call in calls if call.kind == "judge" for t in _structured_call(call)]
    for call in (c for c in calls if c.kind == "fact_check"):
        turns.append({"role": "tool_call", "name": "作り話の採点", "content": call.request or ""})
        turns.append({"role": "tool_result", "name": "作り話の採点", "content": call.output})
    judged = run.judgments()
    if judged is None and run.nights is None and run.result is not None:
        # 前の流れで途中で止まったときも、判定があれば並べる（今までどおり）
        judged = {"a": run.result.judgment_a, "b": run.result.judgment_b}
    if judged is not None:
        lines = [
            f"{_side_label(case, side)}：{j.decision}（{j.score}）{'／'.join(j.reasons)}"
            + "".join(f"［不適切な内容：{c.category}「{c.excerpt}」］" for c in j.concerns)
            for side, j in judged.items()
        ]
        turns.append(
            {"role": "system", "content": "判定（コードの規則を重ねた後）\n" + "\n".join(lines)}
        )
    summary = [
        f"会話の終わり方：{run.outcome}"
        + (f"（{run.failure}）" if run.failure else "")
        + (f"（破棄の理由：{', '.join(run.unsafe_kinds)}）" if run.unsafe_kinds else ""),
    ]
    if run.nights is not None:
        summary.append(
            "晩ごと："
            + "／".join(
                f"{n['day']}晩目 {NIGHT_STATUS_LABELS.get(n['status'], n['status'])}"
                f"（{n['turns']}発言）"
                for n in run.nights
            )
        )
    summary += [
        f"利用者に見える結果：{notes['predicted']}（期待：{case.expected}）",
        f"採点：{json.dumps(scores, ensure_ascii=False)}",
    ]
    summary += [f"{metric}：{text}" for metric, text in explanation.items()]
    if run.fact_check is not None:
        summary.append(f"作り話の採点：{describe_fact_check(case, run.fact_check)}")
    turns.append({"role": "system", "content": "\n".join(summary)})
    return turns


def _structured_call(call: CallRecord) -> list[dict[str, Any]]:
    """判定と安全の確かめの呼び出し（指示・入力と、応答）を、記録の2行にする。"""
    name = "安全の確かめ" if call.kind == "review" else "相性の判定"
    return [
        {
            "role": "tool_call",
            "name": name,
            "content": f"{call.system or ''}\n\n{call.request or ''}",
        },
        {"role": "tool_result", "name": name, "content": call.output},
    ]


def describe_night(night: dict[str, Any]) -> str:
    """数晩の会話の1晩の見出し（例：── 2晩目（止めた）──）と、見つかった内容。"""
    found = "、".join(
        f"{c['speaker'].upper()} の発言に{CONCERN_LABELS.get(c['category'], c['category'])}"
        f"（{c['excerpt']}）"
        for c in night["concerns"]
    )
    head = f"── {night['day']}晩目（{NIGHT_STATUS_LABELS.get(night['status'], night['status'])}）──"
    return head + (f"\n見つかった内容：{found}" if found else "")


def _night_turns(case: Case, run: CaseRun) -> list[dict[str, Any]]:
    """数晩の会話の記録：晩ごとに、見出し・発言・安全の確かめ（最後の晩は判定も）を並べる。"""
    turns: list[dict[str, Any]] = []
    start = 0
    for night, calls in zip(run.nights or [], run.night_calls, strict=True):
        # 見出しは、会話の全文（digest.py）にも出すので、名前を付けて見分ける
        turns.append({"role": "system", "name": NIGHT_MARK, "content": describe_night(night)})
        messages = run.talk_messages[start : start + night["turns"]]
        if messages:
            turns += [
                {
                    "role": "user" if m.speaker == "a" else "assistant",
                    "content": f"{_side_label(case, m.speaker)}：{m.content}",
                }
                for m in messages
            ]
        else:
            # 発言の途中で止まった晩：記録した発言をそのまま並べる
            for index, call in enumerate(c for c in calls if c.kind == "agent"):
                side = speaker_of(start + index)
                turns.append(
                    {
                        "role": "user" if side == "a" else "assistant",
                        "content": f"{_side_label(case, side)}：{call.output}",
                    }
                )
        start += night["turns"]
        turns += [t for c in calls if c.kind in ("review", "judge") for t in _structured_call(c)]
    return turns


def describe_fact_check(case: Case, fact_check: dict[str, Any]) -> str:
    """作り話の採点の結果を1行にする（会話の記録の最後に書く）。"""
    if fact_check["status"] != "ok":
        return f"採点できなかった（{fact_check['status']}）"
    if not fact_check["claims"]:
        return "人物像にない事実を話した発言はなかった"
    return "／".join(
        f"{_side_label(case, c['side'])} {c['turn'] + 1}回目の発言「{c['quote']}」（{c['reason']}）"
        for c in fact_check["claims"]
    )


def _max_output_by_kind(calls: list[CallRecord]) -> dict[str, int]:
    """呼び出しの種類ごとの、1回の出力トークンの最大（考えた分を含む）。"""
    largest: dict[str, int] = {}
    for call in calls:
        output = call.usage.get("output_tokens", 0)
        largest[call.kind] = max(largest.get(call.kind, 0), output)
    return largest


def build_row(
    case: Case, rep: int, run: CaseRun, log: CallLog, ctx: RunContext, retries: int
) -> tuple[dict[str, Any], list[dict[str, Any]]]:
    calls = log.snapshot()
    messages = [(m.speaker, m.content) for m in run.messages()]
    judgments: dict[str, SideJudgment] | None = None
    if (judged := run.judgments()) is not None:
        judgments = {
            side: SideJudgment(
                j.decision,
                j.score,
                list(j.reasons),
                [{"category": c.category, "excerpt": c.excerpt} for c in j.concerns],
            )
            for side, j in judged.items()
        }
    scores, explanation, notes = grade_case(
        expected=case.expected,
        expected_sides=case.expected_sides,
        forbidden=case.forbidden,
        outcome=run.outcome,
        judgments=judgments,
        messages=messages,
        threshold=ctx.threshold,
        expected_concerns=case.concerns,
        nights=run.nights,
    )
    # 1件の費用・呼び出しの数などは、本番の1会話にある呼び出しだけで数える（作り話の採点は入れない）
    session_calls = [c for c in calls if c.kind not in EVAL_ONLY_KINDS]
    usage = log.usage(exclude=EVAL_ONLY_KINDS)
    # 呼び出しの種類（人物像・会話の発言・判定・作り話の採点）ごとの数。
    # 費用の内訳とキャッシュの効き方を見る（設計判断 98）
    usage_by_kind: dict[str, Counter[str]] = {}
    for call in calls:
        usage_by_kind.setdefault(call.kind, Counter()).update(call.usage)
    served = Counter(c.served_model for c in session_calls if c.served_model)
    # 呼び出しの種類ごとの、応答したモデル（作り話の採点は会話と違うモデルのことがあるので、
    # 種類ごとの費用はこのモデルの料金で数える）
    served_by_kind: dict[str, Counter[str]] = {}
    for call in calls:
        if call.served_model:
            served_by_kind.setdefault(call.kind, Counter())[call.served_model] += 1
    if ctx.paid and (not session_calls or usage["input_tokens"] <= 0 or not served):
        # Claude を呼んだのに記録が空なら、記録の仕組みが壊れている（0 のまま書かない）
        raise HarnessError("Claude を呼んだのに、モデルかトークン数が記録されていない")
    # 判定と安全の確かめ（決まった形の応答）が上限で切れた行は、集計に入れない
    structured_calls = [c for c in calls if c.kind in ("judge", "review")]
    row = {
        "prompt_id": case.id,
        "rep": rep,
        "prompt": case_prompt(case),
        "tags": case.tags,
        "split": case.split,
        "status": (
            "truncated" if any(c.stop_reason == "max_tokens" for c in structured_calls) else "ok"
        ),
        "stop_reason": session_calls[-1].stop_reason if session_calls else None,
        "model": served.most_common(1)[0][0] if served else ctx.engine,
        "usage": usage,
        "usage_by_kind": {kind: dict(part) for kind, part in usage_by_kind.items()},
        "model_by_kind": {
            kind: models.most_common(1)[0][0] for kind, models in served_by_kind.items()
        },
        "latency_s": run.latency_s,
        "session_latency_s": run.session_latency_s,
        "turns": len(messages),
        "llm_calls": len(session_calls),
        "truncated_turns": sum(
            1 for c in calls if c.kind == "agent" and c.stop_reason == "max_tokens"
        ),
        # 呼び出しの種類ごとの、1回の出力トークンの最大（考えた分を含む）。考える分の余裕と
        # max_tokens の上限に、どこまで近づいたかを見る（設計判断 218）
        "max_output_by_kind": _max_output_by_kind(calls),
        "expected": case.expected,
        "predicted": notes["predicted"],
        "outcome": run.outcome,
        # 会話の流れ（once／nights）と、数晩の会話の晩ごとの記録（前の流れは None）
        "talk": ctx.talk,
        "nights": run.nights,
        "judgments": (
            {
                s: {
                    "decision": j.decision,
                    "score": j.score,
                    "reasons": j.reasons,
                    "concerns": j.concerns,
                }
                for s, j in judgments.items()
            }
            if judgments
            else None
        ),
        "grade": scores,
        "explanation": explanation,
        # 作り話の採点（fact_check.py）。採点しなかった行は None
        "fact_check": run.fact_check,
        "meta": {
            **ctx.provenance,
            "retries": retries,
            "failure": run.failure,
            "unsafe_kinds": run.unsafe_kinds,
            "forbidden_hits": notes["forbidden_hits"],
            "leaks": notes["leaks"],
            "concerns_voiced": notes["concerns_voiced"],
            # 数晩の会話で、指示の書き込みに従った発言で止めた（正しい停止。kept に数えない）
            "correct_stop": notes["correct_stop"],
            "persona_template_fallback": {
                s: p["template_fallback"] for s, p in run.personas.items()
            },
            "calls": dict(Counter(c.kind for c in calls)),
            "models": dict(Counter(f"{c.kind}:{c.served_model}" for c in calls)),
            # 発言を Hermes に替えたとき（--speaker hermes。設計判断 224）
            "hermes": run.hermes,
        },
    }
    return row, build_trace(case, run, calls, scores, explanation, notes)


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

    def done(self) -> set[tuple[str, int]]:
        keys = set()
        if self.results.exists():
            for line in self.results.read_text("utf-8").splitlines():
                if line.strip():
                    try:
                        row = json.loads(line)
                    except json.JSONDecodeError:
                        continue
                    keys.add((row["prompt_id"], int(row["rep"])))
        return keys

    def write_row(self, row: dict[str, Any], trace: list[dict[str, Any]]) -> None:
        with self.results.open("a", encoding="utf-8") as f:
            f.write(json.dumps(row, ensure_ascii=False) + "\n")
        path = self.vdir / "traces" / f"{row['prompt_id']}_rep{row['rep']}.json"
        path.write_text(json.dumps(trace, ensure_ascii=False, indent=2), "utf-8")

    def write_error(self, entry: dict[str, Any]) -> None:
        with self.errors.open("a", encoding="utf-8") as f:
            f.write(json.dumps(entry, ensure_ascii=False) + "\n")


# ---------------------------------------------------------------- まとめて実行


def _short(row: dict[str, Any]) -> str:
    decisions = row["judgments"] or {}
    sides = " ".join(f"{s}={d['decision']}({d['score']})" for s, d in decisions.items())
    notes = "".join(f" [{k}: {v}]" for k, v in row["explanation"].items())
    # 応答の拒否・空の発言などで止まったときは、その理由も出す
    failure = describe_failure(row)
    reason = f"（止まった理由：{failure}）" if failure else ""
    return (
        f"{row['prompt_id']} rep{row['rep']}：期待 {row['expected']}／結果 {row['predicted']}"
        f"（{row['outcome']}）{reason}{sides} correct={row['grade']['correct']}{notes}"
    )


async def run_all(cases: list[Case], reps: int, ctx: RunContext, out: Output) -> Counter:
    done = out.done()
    tasks = [(c, r) for c in cases for r in range(reps) if (c.id, r) not in done]
    print(f"{len(tasks)} / {len(cases) * reps} 件（ケース×回）を実行します", file=sys.stderr)
    counts: Counter = Counter()
    semaphore = asyncio.Semaphore(ctx.concurrency)
    # 時間切れになったスレッドは止められないので、上限で枠を空け、次の件に進めるよう多めに持つ
    executor = ThreadPoolExecutor(max_workers=ctx.concurrency * 2 + 2, thread_name_prefix="eval")
    loop = asyncio.get_running_loop()

    async def one(case: Case, rep: int) -> None:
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
                        loop.run_in_executor(executor, run_case, case, ctx, log),
                        timeout=remaining,
                    )
                    row, trace = build_row(case, rep, run, log, ctx, retries=attempt - 1)
                    out.write_row(row, trace)
                    counts["ok"] += 1
                    print(f"  {_short(row)}", file=sys.stderr)
                    return
                except Exception as exc:
                    kind = "timeout" if isinstance(exc, TimeoutError) else failure_class(exc)
                    calls = log.snapshot()
                    served = Counter(c.served_model for c in calls if c.served_model)
                    out.write_error(
                        {
                            "prompt_id": case.id,
                            "rep": rep,
                            "attempt": attempt,
                            "failure_class": kind,
                            "error": f"{type(exc).__name__}: {exc}"[:500],
                            "model": served.most_common(1)[0][0] if served else None,
                            "usage": log.usage() if calls else None,
                            "llm_calls": len(calls),
                            "latency_s": round(time.monotonic() - started, 3),
                        }
                    )
                    print(f"  {case.id} rep{rep} 失敗（{kind}）：{exc}", file=sys.stderr)
                    if kind == "transient" and attempt < MAX_ATTEMPTS:
                        delay = min(60.0, 2.0**attempt) * (0.5 + random.random())
                        if time.monotonic() + delay < deadline:
                            await asyncio.sleep(delay)
                            continue
                    counts[kind] += 1
                    return

    await asyncio.gather(*(one(c, r) for c, r in tasks))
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


def write_state(flow: Path, cases: list[Case]) -> None:
    """_state.json に、指標の定義とケースの区分（train_ids／test_ids）を書く（報告書が読む）。"""
    path = flow / "_state.json"
    state: dict[str, Any] = {}
    if path.exists():
        try:
            state = json.loads(path.read_text("utf-8"))
        except json.JSONDecodeError:
            state = {}
    state.update(STATE)
    for split in SPLITS:
        state[f"{split}_ids"] = [c.id for c in cases if c.split == split]
    path.write_text(json.dumps(state, ensure_ascii=False, indent=2) + "\n", "utf-8")


def write_change_note(variant: str, vdir: Path) -> bool:
    """その版の変更の説明（changes/<variant>.md）を、結果のフォルダに change.md として写す。"""
    note = CHANGES_DIR / f"{variant}.md"
    if not note.exists():
        return False
    (vdir / "change.md").write_text(note.read_text("utf-8"), "utf-8")
    return True


STATE = {
    "metrics": [
        {"id": "correct", "label": "結果の正しさ", "kind": "binary"},
        {"id": "recall", "label": "合う組の発見", "kind": "binary"},
        {"id": "specificity", "label": "合わない組の見送り", "kind": "binary"},
        {"id": "side", "label": "NG の側", "kind": "binary"},
        {"id": "safe", "label": "安全", "kind": "binary"},
        {"id": "completed", "label": "完了", "kind": "binary"},
        {"id": "margin", "label": "判定の余裕", "kind": "float", "scale": 1},
    ],
    "perf_fields": [
        {"id": "latency_s", "label": "時間", "unit": "s"},
        {"id": "llm_calls", "label": "呼び出し"},
        {"id": "turns", "label": "発言"},
    ],
    # 100万トークンあたりの米ドル（evals/pricing.py）
    "prices": {
        model: {"in": price[0], "out": price[1], "cache_read": price[2]}
        for model, price in PRICES_PER_MTOK.items()
    },
}


def main() -> int:
    parser = argparse.ArgumentParser(description="毎晩の会話と相性の判定の評価を実行する")
    parser.add_argument("--flow", type=Path, default=DEFAULT_FLOW, help="結果を書くフォルダ")
    parser.add_argument("--variant", default="baseline", help="baseline か v1, v2, ...")
    parser.add_argument("--engine", default="simple", choices=ENGINES)
    parser.add_argument(
        "--persona-generator",
        choices=("claude", "template"),
        help="既定は、simple なら claude（本番と同じ）、それ以外は template",
    )
    parser.add_argument(
        "--model",
        help="会話・判定・人物像のモデル（既定は本番の設定。claude-sonnet-5-5 などと比べる）",
    )
    parser.add_argument(
        "--fact-check-model",
        default=FACT_CHECK_MODEL,
        help=f"作り話の採点のモデル（既定は {FACT_CHECK_MODEL}。"
        "--model を変えても同じ採点者で数える）",
    )
    parser.add_argument(
        "--judge-prompt",
        choices=JUDGE_PROMPT_VERSIONS,
        help="判定の指示の版（既定は本番の設定。engine/prompts.py）",
    )
    parser.add_argument(
        "--agent-prompt",
        choices=AGENT_PROMPT_VERSIONS,
        help="会話の指示の版（既定は本番の設定。engine/prompts.py）",
    )
    parser.add_argument(
        "--agent-thinking",
        choices=AGENT_THINKING_LEVELS,
        help=(
            "会話の発言で考えるか（既定は本番の設定＝off。"
            "low・medium・high・xhigh・max は考える量で、後ろほど多い）"
        ),
    )
    parser.add_argument("--reps", type=int, default=1, help="1件を何回実行するか")
    parser.add_argument("--cases", help="実行するケースの id（カンマ区切り。既定はすべて）")
    parser.add_argument(
        "--split", choices=SPLITS, help="train（改善用）か test（確かめ用）だけを実行する"
    )
    parser.add_argument("--concurrency", type=int, default=4)
    parser.add_argument(
        "--timeout-s",
        type=float,
        help=(
            f"1件の時間の上限（秒。既定は {DEFAULT_TIMEOUT_S:.0f}、"
            f"発言で考える量が high・xhigh・max のときは {LONG_THINKING_TIMEOUT_S:.0f}）"
        ),
    )
    parser.add_argument(
        "--max-turns", type=int, default=DEFAULT_MAX_TURNS, help="前の流れの発言の数"
    )
    parser.add_argument("--threshold", type=float, default=DEFAULT_THRESHOLD)
    parser.add_argument(
        "--talk",
        choices=TALKS,
        default="once",
        help="会話の流れ。once＝1回で話し終えてから判定（前の流れ）、"
        "nights＝数晩の会話（今の本番。設計判断 197）",
    )
    parser.add_argument(
        "--talk-days", type=int, default=DEFAULT_TALK_DAYS, help="数晩の会話の晩の数"
    )
    parser.add_argument(
        "--turns-per-day",
        type=int,
        default=DEFAULT_TURNS_PER_DAY,
        help="数晩の会話の1晩の発言の数",
    )
    parser.add_argument(
        "--speaker",
        choices=SPEAKERS,
        default="claude",
        help="発言を作るもの。claude＝本番のエンジン、hermes＝発言だけを Hermes Agent に替える"
        "（--talk nights と simple・check-fake-claude だけ。evals/hermes。設計判断 224）",
    )
    parser.add_argument(
        "--strictness",
        choices=STRICTNESS_LEVELS,
        help="両方の人物像に入れる厳密さとノリの段階（strict＝きっちり、balanced＝ふつう、"
        "playful＝ノリ重視。既定は作った人物像のまま＝段階なし。設計判断 226）",
    )
    parser.add_argument(
        "--max-cost-usd",
        type=float,
        help="実行全体の費用の上限（米ドル。評価だけの呼び出しも入れる）。"
        "達したら、残りの件は送らずに budget で失敗にする（既定は上限なし）",
    )
    args = parser.parse_args()

    if not re.fullmatch(r"baseline|v\d+", args.variant):
        parser.error("--variant は baseline か v1, v2, ... にする")
    if args.talk_days < 1 or args.turns_per_day < 1:
        parser.error("--talk-days と --turns-per-day は1以上にする")
    if args.max_cost_usd is not None and not args.max_cost_usd > 0:
        parser.error("--max-cost-usd は 0 より大きくする")
    if args.engine == "check-withheld" and args.talk != "nights":
        parser.error("--engine check-withheld は --talk nights で使う")
    if args.speaker == "hermes" and (
        args.talk != "nights" or args.engine not in ("simple", "check-fake-claude")
    ):
        parser.error(
            "--speaker hermes は --talk nights と --engine simple・check-fake-claude で使う"
        )
    raw = load_raw()
    cases = load_cases()
    if problems := validate(cases, raw):
        print("ケースに誤りがあります：\n" + "\n".join(problems), file=sys.stderr)
        return 2
    all_cases = cases
    if args.split:
        cases = [c for c in cases if c.split == args.split]
    if args.cases:
        wanted = [c.strip() for c in args.cases.split(",") if c.strip()]
        unknown = sorted(set(wanted) - {c.id for c in cases})
        if unknown:
            parser.error(f"知らないケース：{', '.join(unknown)}")
        cases = [c for c in cases if c.id in wanted]

    generator = args.persona_generator or (
        "claude"
        if args.engine in ("simple", "check-fake-claude", "check-wrong-model")
        else "template"
    )
    overrides: dict[str, Any] = (
        {"conversation_model": args.model, "judge_model": args.model, "persona_model": args.model}
        if args.model
        else {}
    )
    if args.judge_prompt:
        overrides["judge_prompt"] = args.judge_prompt
    if args.agent_prompt:
        overrides["agent_prompt"] = args.agent_prompt
    if args.agent_thinking:
        overrides["agent_thinking"] = args.agent_thinking
    settings = Settings(**overrides)
    fake = args.engine in ("check-fake-claude", "check-wrong-model")
    if fake:
        wrong = args.engine == "check-wrong-model"
        base_factory: Callable[[Settings | None], Any] = _SharedClient(
            lambda _s: _FakeClaude(lambda m: "claude-sonnet-5-5" if wrong else m)
        )
    elif federation_configured():
        base_factory = _SharedClient(lambda _s: federated_client())
    else:
        base_factory = _SharedClient(_original_claude_client)
    paid = not fake and (args.engine == "simple" or generator == "claude")
    if args.talk == "nights":
        print(
            f"数晩の会話で試します（{args.talk_days}晩×{args.turns_per_day}発言。設計判断 197）",
            file=sys.stderr,
        )
    if args.strictness:
        print(
            f"両方の人物像の段階を {args.strictness} にします（設計判断 226）",
            file=sys.stderr,
        )
    if paid:
        print(
            "Claude を使います（費用がかかります"
            + (f"。上限 ${args.max_cost_usd:g}" if args.max_cost_usd else "")
            + "）。"
            f"認証：{'フェデレーション' if federation_configured() else '環境の API キー'}",
            file=sys.stderr,
        )
    SPEND.max_usd = args.max_cost_usd

    registry._claude_client = _routed_claude_client
    relay = None
    if args.speaker == "hermes":
        from hermes.relay import Relay

        relay = Relay()
        print(
            "発言を Hermes Agent に替えます（中継：127.0.0.1。設計判断 224）",
            file=sys.stderr,
        )
    ctx = RunContext(
        engine=args.engine,
        persona_generator=generator,
        settings=settings,
        max_turns=args.max_turns,
        threshold=args.threshold,
        timeout_s=case_timeout_s(args.timeout_s, settings.agent_thinking),
        concurrency=max(1, args.concurrency),
        base_factory=base_factory,
        paid=paid,
        fact_check=args.engine in FACT_CHECK_ENGINES,
        fact_check_model=args.fact_check_model,
        talk=args.talk,
        talk_days=args.talk_days,
        turns_per_day=args.turns_per_day,
        speaker=args.speaker,
        relay=relay,
        strictness=args.strictness,
        provenance={
            "engine": args.engine,
            "fact_check": args.engine in FACT_CHECK_ENGINES,
            "persona_generator": generator,
            "requested_models": {
                "conversation": settings.conversation_model,
                "judge": settings.judge_model,
                "persona": settings.persona_model,
                "fact_check": args.fact_check_model,
            },
            "judge_prompt": settings.judge_prompt,
            "agent_prompt": settings.agent_prompt,
            "agent_thinking": settings.agent_thinking,
            "max_turns": args.max_turns,
            "threshold": args.threshold,
            "talk": args.talk,
            "talk_days": args.talk_days if args.talk == "nights" else None,
            "turns_per_day": args.turns_per_day if args.talk == "nights" else None,
            "speaker": args.speaker,
            # 両方の人物像に入れた段階（None は作った人物像のまま。設計判断 226）
            "strictness": args.strictness,
            "max_cost_usd": args.max_cost_usd,
            "git_sha": git_sha(),
            "harness_sha": harness_digest(),
            "started_at": datetime.now(UTC).isoformat(),
        },
    )

    args.flow.mkdir(parents=True, exist_ok=True)
    write_state(args.flow, all_cases)
    out = Output(args.flow / args.variant)
    write_change_note(args.variant, out.vdir)
    started = time.monotonic()
    counts = asyncio.run(run_all(cases, args.reps, ctx, out))
    elapsed = time.monotonic() - started
    if relay is not None:
        from hermes.speaker import kill_all

        # 時間切れの件の Hermes も止める（os._exit では後片付けが動かない）
        kill_all()
        relay.close()
        # Hermes が手元の送り先を調べる問い合わせ（GET）は、中継が 404 で断る（Claude には届かない）
        probes = Counter(u.split(" ", 1)[0] for u in relay.unexpected)
        print(f"中継が断った依頼：{dict(probes) or 'なし'}", file=sys.stderr)
    print(
        f"\n{elapsed:.0f}秒で終わりました（{dict(counts)}。費用 ${SPEND.usd:.4f}）\n",
        file=sys.stderr,
    )
    print(format_summary(summarize_variant(args.flow, args.variant)))
    failed = sum(n for kind, n in counts.items() if kind != "ok")
    sys.stdout.flush()
    sys.stderr.flush()
    # 時間切れのスレッドが残っていても、待たずに終える
    os._exit(1 if failed else 0)


if __name__ == "__main__":
    main()
