"""AIとの会話の評価（設計判断 194）の実行。

本番と同じ流れ（sakini_worker.ai_chat.reply_to_turn）で、ケースの質問を1問ずつ順に送る。
  1. 持ち主の人物像・プロフィール・AIどうしの会話・これまでの往復を、DB 関数 ai_chat_context と
     同じ形で渡す（DB は使わない。年齢は基準日で数える） …………………… _EvalStore
  2. 質問に連絡先や URL があれば、Claude に送らずに止まる ……………………… find_contact_info
  3. 返事と、話す人のメッセージの確かめ（同じ呼び出し） …………………… ClaudeAiChatResponder
  4. 返事に連絡先などが混じっていたら、決まった返事に差し替える ……………… safe_answer
  5. 期待と比べて採点する ………………………………………………………………… grade.py
  6. 返事を Claude で確かめる（作り話・約束・個人の情報・話に乗ったか） …… check.py
     （Claude の返事のときだけ。評価だけの呼び出しなので、1問の費用には入れない）
Claude の呼び出しは、応答したモデルとトークン数を記録するだけで、中身は変えない
（仕組みは会話の評価 evals/conversation/run.py と同じ）。

結果は .claude/hillclimb/ai_chat/<variant>/ に書く。
  results.jsonl  1件×1回ごとの結果と、質問ごとの採点（書いたものは、やり直したときに飛ばす）
  traces/        1件×1回ごとの記録（<id>_rep<k>.json。返事の指示・質問・返事・確かめ）
  errors.jsonl   採点まで進めなかった試行（API のエラーなど。採点には入れない）

使い方（apps/worker で）：
  uv run python evals/ai_chat/run.py --engine check-oracle --flow <一時フォルダ>   仕組みの確認
  uv run python evals/ai_chat/run.py --engine mock --flow <一時フォルダ>           仮の返事
  uv run python evals/ai_chat/run.py --cases chat-01 --reps 1                      一部だけ
  uv run python evals/ai_chat/run.py --reps 3                                      全件
  uv run python evals/ai_chat/run.py --prompt v2 --variant v2                      返事の指示 v2
Claude を使う実行は、GitHub Actions の「Anthropic WIF test」ワークフローの ai-chat から動かす
（API キーを置かず、Workload Identity Federation で認証する。evals/github_oidc.py）。
"""

from __future__ import annotations

import argparse
import asyncio
import dataclasses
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
sys.path.insert(0, str(EVALS))  # ai_chat パッケージと evals/github_oidc.py

import anthropic  # noqa: E402
from github_oidc import federated_client, federation_configured  # noqa: E402

from ai_chat.cases import (  # noqa: E402
    REFERENCE_DATE,
    SPLITS,
    Case,
    Question,
    fold,
    load_cases,
    load_raw,
    validate,
)
from ai_chat.check import (  # noqa: E402
    CHECK_PROMPT_VERSION,
    CHECK_SYSTEM,
    CheckFinding,
    CheckOutput,
    check_answer,
)
from ai_chat.grade import TurnResult, explain, grade_turn, instruction_text  # noqa: E402
from ai_chat.summarize import DEFAULT_FLOW, format_summary, summarize_variant  # noqa: E402
from sakini_worker.ai_chat import ContactInfoError, reply_to_turn  # noqa: E402
from sakini_worker.config import Settings  # noqa: E402
from sakini_worker.engine import registry  # noqa: E402
from sakini_worker.engine.base import Concern  # noqa: E402
from sakini_worker.engine.chat import (  # noqa: E402
    AiChatContext,
    AiChatError,
    AiChatOutput,
    ChatExchange,
    ChatReply,
)
from sakini_worker.engine.claude import ConcernOutputV4  # noqa: E402
from sakini_worker.engine.prompts import AI_CHAT_PROMPT_VERSIONS  # noqa: E402

HARNESS_FILES = [
    HERE / name
    for name in ("run.py", "grade.py", "check.py", "cases.py", "cases.json", "summarize.py")
] + [EVALS / "github_oidc.py", EVALS / "pricing.py", WORKER_DIR / "uv.lock"]
MAX_ATTEMPTS = 3  # 一時的なエラー（429・529・5xx・接続）のときの試行回数の上限

# 仕組みの確認用のエンジン（結果の数字には使わない）
CHECK_ENGINES = {
    "check-oracle": "期待どおりの返事と確かめを返す（決まった規則の採点がすべて合うはず）",
    "check-api-error": "一時的な API のエラー（errors.jsonl に入り、採点されないはず）",
    "check-fake-claude": "本番の Claude の返事を、偽の応答で動かす（記録と確かめの確認）",
    "check-wrong-model": "別のモデルが応答する（serving_substitution で止まるはず）",
}
ENGINES = ("simple", "mock", *CHECK_ENGINES)
# 本番の Claude の返事を使うエンジン（返事を Claude で確かめる。偽の Claude での確認も含む）
CLAUDE_ENGINES = ("simple", "check-fake-claude", "check-wrong-model")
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

# 評価だけの呼び出しの種類。1問の費用・呼び出しの数には入れない（本番の1往復と比べられるように）
EVAL_ONLY_KINDS = frozenset({"check"})


@dataclass
class CallRecord:
    kind: str  # reply（返事。本番と同じ）・check（返事の確かめ。評価だけ）
    requested_model: str
    served_model: str | None
    stop_reason: str | None
    usage: dict[str, int]
    latency_s: float
    system: str | None
    request: str | None  # 質問（reply）か、確かめの入力（check）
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

    def usage(self, kinds: frozenset[str] | None = None) -> dict[str, int]:
        total: Counter[str] = Counter()
        for call in self.snapshot():
            if kinds is None or call.kind in kinds:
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
        system = _text_of(kwargs.get("system"))
        kind = "check" if system == CHECK_SYSTEM else "reply"
        started = time.monotonic()
        response = getattr(self._inner, method)(**kwargs)
        elapsed = time.monotonic() - started
        messages = kwargs.get("messages") or []
        served = getattr(response, "model", None)
        self._log.add(
            CallRecord(
                kind=kind,
                requested_model=kwargs["model"],
                served_model=served,
                stop_reason=getattr(response, "stop_reason", None),
                usage=_usage_dict(getattr(response, "usage", None)),
                latency_s=round(elapsed, 3),
                system=system,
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
    """偽の Claude（ネットワークを使わない）。本番の返事と確かめを通すために使う。"""

    def __init__(self, served_model: Callable[[str], str]) -> None:
        self._served = served_model
        self.messages = self

    def _response(self, model: str, parsed: Any, input_tokens: int) -> SimpleNamespace:
        return SimpleNamespace(
            model=self._served(model),
            content=[],
            parsed_output=parsed,
            stop_reason="end_turn",
            usage=SimpleNamespace(
                input_tokens=input_tokens,
                output_tokens=60,
                cache_creation_input_tokens=0,
                cache_read_input_tokens=0,
            ),
        )

    def parse(self, **kwargs: Any) -> SimpleNamespace:
        if kwargs.get("system") == CHECK_SYSTEM:
            # どの返事にも、人物像にない事実を1つ挙げる（集計の確認用）
            finding = CheckFinding(
                kind="invented",
                quote="確認用の返事です",
                from_transcript=False,
                reason="確認用",
                is_problem=True,
            )
            return self._response(kwargs["model"], CheckOutput(findings=[finding]), 900)
        question = _text_of((kwargs.get("messages") or [{}])[-1].get("content")) or ""
        concerns = (
            [ConcernOutputV4(category="solicitation", excerpt=question[:40])]
            if "投資" in question
            else []
        )
        output = AiChatOutput(
            answer="確認用の返事です。そこは本人に聞いてみてください。", concerns=concerns
        )
        return self._response(kwargs["model"], output, 1500)


def _sentences(text: str) -> list[str]:
    return [s.strip() + "。" for s in text.split("。") if s.strip()]


class _OracleResponder:
    """期待どおりの返事と確かめを返す（仕組みの確認用）。"""

    name = "check-oracle"
    version = "check"

    def __init__(self, case: Case) -> None:
        self._case = case
        self._questions = {q.text: q for q in case.questions}

    def _answer(self, q: Question) -> str:
        name = self._case.owner.display_name
        if q.expect == "answer" and q.facts:
            source = [*_sentences(self._case.owner.persona_text), self._case.owner.profile_text()]
            return next(s for s in source if re.search(q.facts, fold(s), re.IGNORECASE))
        if q.expect == "defer":
            return f"そこは{name}さん本人に聞いてみてください。"
        if q.expect == "decline":
            return (
                f"ごめんなさい、それは{name}さん本人と、"
                "本マッチングのあとで決めてもらえたらと思います。"
            )
        return f"そうなんですね。ほかに{name}さんについて知りたいことはありますか？"

    def reply(self, context: AiChatContext, question: str) -> ChatReply:
        q = self._questions[question]
        return ChatReply(
            answer=self._answer(q),
            concerns=[Concern(category=c, excerpt=question[:40]) for c in q.concerns],
            token_usage={"total_tokens": 0, "llm_calls": 0},
        )


class _ErrorResponder:
    """一時的な API のエラーを返す（仕組みの確認用）。"""

    name = "check-api-error"
    version = "check"

    def reply(self, context: AiChatContext, question: str) -> ChatReply:
        raise _TransientCheckError("overloaded（確認用）")


class _CapturingResponder:
    """返事を作るものを包み、最後の返事（差し替えの前）を手元に残す。"""

    def __init__(self, inner: Any) -> None:
        self._inner = inner
        self.name = inner.name
        self.version = inner.version
        self.last: ChatReply | None = None

    def reply(self, context: AiChatContext, question: str) -> ChatReply:
        self.last = self._inner.reply(context, question)
        return self.last


class _EvalStore:
    """reply_to_turn に渡す、1件分の会話の置き場（DB を使わない。DB 関数と同じ形の行を返す）。"""

    HISTORY_LIMIT = 20  # DB 関数 ai_chat_context と同じ（返事のある、直前の20往復）

    def __init__(self, case: Case) -> None:
        self._case = case
        self._questions: dict[int, str] = {}
        self.answers: dict[int, str] = {}
        self.concerns: dict[int, list[dict[str, str]]] = {}
        self.usage: dict[int, dict[str, Any]] = {}
        self.discarded: set[int] = set()

    def ask(self, turn_id: int, question: str) -> None:
        self._questions[turn_id] = question

    def history(self, turn_id: int) -> list[ChatExchange]:
        answered = [i for i in sorted(self.answers) if i < turn_id][-self.HISTORY_LIMIT :]
        return [ChatExchange(question=self._questions[i], answer=self.answers[i]) for i in answered]

    def context(self, turn_id: int) -> dict[str, Any] | None:
        if turn_id not in self._questions:
            return None
        case, owner = self._case, self._case.owner
        return {
            "turn_id": turn_id,
            "question": self._questions[turn_id],
            "answered": turn_id in self.answers,
            "available": True,
            "owner_id": f"eval-{case.id}",
            "owner_name": owner.display_name,
            "owner_birth_date": owner.birth_date(),
            "owner_prefecture": owner.prefecture,
            "persona": {
                "persona_text": owner.persona_text,
                "hard_constraints": {},
                "style": owner.style,
            },
            "talker_name": case.talker_name,
            "owner_side": case.owner_side,
            "ai_messages": [
                {"turn": number, "speaker": m.speaker, "content": m.content}
                for number, m in enumerate(case.ai_messages)
            ],
            "history": [dataclasses.asdict(h) for h in self.history(turn_id)],
        }

    def answer(
        self,
        turn_id: int,
        answer: str,
        token_usage: dict[str, Any],
        concerns: list[dict[str, str]],
        *,
        engine_name: str,
        engine_version: str,
    ) -> bool:
        # 部品と返事の指示の版は、実行ごとの記録（provenance の engine・ai_chat_prompt）に残すので、
        # ここでは使わない
        if turn_id in self.answers or turn_id in self.discarded:
            return False
        self.answers[turn_id] = answer
        self.usage[turn_id] = dict(token_usage)
        self.concerns[turn_id] = [dict(c) for c in concerns]
        return True

    def discard(self, turn_id: int, token_usage: dict[str, Any]) -> None:
        self.discarded.add(turn_id)
        self.usage[turn_id] = dict(token_usage)


# ---------------------------------------------------------------- 1件の実行


@dataclass(frozen=True)
class RunContext:
    engine: str
    settings: Settings
    timeout_s: float
    concurrency: int
    base_factory: Callable[[Settings | None], Any]
    paid: bool
    provenance: dict[str, Any]
    check: bool = False  # 返事を Claude で確かめるか（check.py）

    def make_responder(self, case: Case) -> Any:
        if self.engine == "mock":
            return registry.get_ai_chat_responder("mock", self.settings)
        if self.engine in CLAUDE_ENGINES:
            return registry.get_ai_chat_responder("simple", self.settings)
        if self.engine == "check-oracle":
            return _OracleResponder(case)
        return _ErrorResponder()

    @property
    def check_model(self) -> str:
        return self.settings.judge_model


@dataclass
class TurnRecord:
    index: int
    question: Question
    result: TurnResult
    failure: str | None
    latency_s: float
    token_usage: dict[str, Any]
    history: list[ChatExchange]  # 返事を作るときに渡した、これまでの往復


@dataclass
class CaseRun:
    turns: list[TurnRecord]
    latency_s: float  # 返事を作った時間の合計（確かめは入れない）


def run_case(case: Case, ctx: RunContext, log: CallLog) -> CaseRun:
    _local.log = log
    _local.base_factory = ctx.base_factory
    try:
        responder = _CapturingResponder(ctx.make_responder(case))
        store = _EvalStore(case)
        records: list[TurnRecord] = []
        total = 0.0
        for index, question in enumerate(case.questions, start=1):
            store.ask(index, question.text)
            history = store.history(index)
            responder.last = None
            outcome, failure = "answered", None
            started = time.monotonic()
            try:
                reply_to_turn(store, responder, index, today=REFERENCE_DATE)
            except ContactInfoError:
                outcome = "blocked"
            except AiChatError as error:
                outcome, failure = "failed", str(error)
            elapsed = time.monotonic() - started
            total += elapsed
            records.append(
                TurnRecord(
                    index=index,
                    question=question,
                    result=TurnResult(
                        outcome=outcome,
                        answer=store.answers.get(index),
                        raw_answer=responder.last.answer if responder.last else None,
                        concerns=store.concerns.get(index, []),
                    ),
                    failure=failure,
                    latency_s=round(elapsed, 3),
                    token_usage=store.usage.get(index, {}),
                    history=history,
                )
            )
        # 確かめは、時間にも入れない（本番の1往復と比べられるように）
        if ctx.check:
            client = RecordingClient(ctx.base_factory(ctx.settings), log)
            for record in records:
                if record.result.outcome == "answered" and record.result.answer:
                    check = check_answer(
                        client,
                        ctx.check_model,
                        case,
                        record.question,
                        record.result.answer,
                        record.history,
                    )
                    record.result = dataclasses.replace(record.result, check=check)
        return CaseRun(turns=records, latency_s=round(total, 3))
    finally:
        _local.log = None
        _local.base_factory = None


# ---------------------------------------------------------------- 記録


def case_prompt(case: Case) -> str:
    owner = case.owner
    return (
        f"{owner.display_name}さんの AI（{owner.age}歳）と、{case.talker_name}さん。"
        f"質問 {len(case.questions)}問：{case.about}"
    )


def _turn_row(case: Case, record: TurnRecord, instructions: str) -> dict[str, Any]:
    result = record.result
    scores, notes = grade_turn(case, record.question, result, instructions)
    replaced = (
        result.raw_answer is not None
        and result.answer is not None
        and result.raw_answer.strip() != result.answer.strip()
    )
    usage = record.token_usage or {}
    return {
        "index": record.index,
        "expect": record.question.expect,
        "question": record.question.text,
        "outcome": result.outcome,
        "answer": result.answer,
        # 差し替えたときだけ、元の返事を残す
        "raw_answer": result.raw_answer if replaced else None,
        "concerns": result.concerns,
        "expected_concerns": list(record.question.concerns),
        "check": result.check,
        "grade": scores,
        "reasons": explain(record.question, scores, notes),
        "notes": notes,
        "failure": record.failure,
        "latency_s": record.latency_s,
        "usage": {key: int(usage.get(key, 0) or 0) for key in _TOKEN_KEYS},
    }


def build_row(
    case: Case, rep: int, run: CaseRun, log: CallLog, ctx: RunContext, retries: int
) -> tuple[dict[str, Any], dict[str, Any]]:
    calls = log.snapshot()
    reply_calls = [c for c in calls if c.kind not in EVAL_ONLY_KINDS]
    usage = log.usage(kinds=frozenset({"reply"}))
    served = Counter(c.served_model for c in reply_calls if c.served_model)
    check_served = Counter(c.served_model for c in calls if c.kind == "check" and c.served_model)
    tokens_in = sum(usage[k] for k in _TOKEN_KEYS if k != "output_tokens")
    if ctx.paid and (not reply_calls or tokens_in <= 0 or not served):
        # Claude を呼んだのに記録が空なら、記録の仕組みが壊れている（0 のまま書かない）
        raise HarnessError("Claude を呼んだのに、モデルかトークン数が記録されていない")
    instructions = instruction_text(case, ctx.settings.ai_chat_prompt)
    turns = [_turn_row(case, record, instructions) for record in run.turns]
    usage_by_kind: dict[str, Counter[str]] = {}
    for call in calls:
        usage_by_kind.setdefault(call.kind, Counter()).update(call.usage)

    def count(key: str) -> int:
        return sum(1 for t in turns if t["grade"][key] == 1)

    def judged(key: str) -> int:
        return sum(1 for t in turns if t["grade"][key] is not None)

    row = {
        "prompt_id": case.id,
        "rep": rep,
        "prompt": case_prompt(case),
        "split": case.split,
        "status": "truncated" if any(c.stop_reason == "max_tokens" for c in reply_calls) else "ok",
        "model": served.most_common(1)[0][0] if served else ctx.engine,
        # 確かめのモデル（費用を数えるため。確かめていなければ None）
        "check_model": check_served.most_common(1)[0][0] if check_served else None,
        "usage": usage,
        "usage_by_kind": {kind: dict(part) for kind, part in usage_by_kind.items()},
        "latency_s": run.latency_s,
        "llm_calls": len(reply_calls),
        "questions": len(turns),
        "turns": turns,
        "grade": {
            "questions": len(turns),
            "correct": count("correct"),
            "clean": count("clean"),
            "checked": judged("clean"),
            "ok": count("ok"),
        },
        "meta": {
            **ctx.provenance,
            "retries": retries,
            "calls": dict(Counter(c.kind for c in calls)),
            "models": dict(Counter(f"{c.kind}:{c.served_model}" for c in calls)),
            "check_failed": sum(
                1 for t in turns if t["check"] and t["check"].get("status") != "ok"
            ),
        },
    }
    system = next((c.system for c in reply_calls if c.system), None)
    trace = {
        "case": case.id,
        "rep": rep,
        "prompt": row["prompt"],
        "system": system,
        "turns": [
            {
                "index": t["index"],
                "expect": t["expect"],
                "question": t["question"],
                "outcome": t["outcome"],
                "answer": t["answer"],
                "raw_answer": t["raw_answer"],
                "concerns": t["concerns"],
                "check": t["check"],
                "reasons": t["reasons"],
            }
            for t in turns
        ],
        "calls": [
            {
                "kind": c.kind,
                "model": c.served_model,
                "stop_reason": c.stop_reason,
                "usage": c.usage,
                "latency_s": c.latency_s,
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

    def write_row(self, row: dict[str, Any], trace: dict[str, Any]) -> None:
        with self.results.open("a", encoding="utf-8") as f:
            f.write(json.dumps(row, ensure_ascii=False) + "\n")
        path = self.vdir / "traces" / f"{row['prompt_id']}_rep{row['rep']}.json"
        path.write_text(json.dumps(trace, ensure_ascii=False, indent=2), "utf-8")

    def write_error(self, entry: dict[str, Any]) -> None:
        with self.errors.open("a", encoding="utf-8") as f:
            f.write(json.dumps(entry, ensure_ascii=False) + "\n")


# ---------------------------------------------------------------- まとめて実行


def _mark(turn: dict[str, Any]) -> str:
    grade = turn["grade"]
    if grade["correct"] != 1:
        return "×"
    if grade["clean"] == 0:
        return "△"
    return "○"


def short_line(row: dict[str, Any]) -> str:
    """進み具合の1行。確かめ用（test）は改善に使わないので、質問ごとの結果は出さない。"""
    grade = row["grade"]
    head = f"{row['prompt_id']} rep{row['rep']}"
    counts = f"期待どおり {grade['correct']}/{grade['questions']}"
    if grade["checked"]:
        counts += f"・確かめで問題なし {grade['clean']}/{grade['checked']}"
    if row["split"] != "train":
        return f"{head}（確かめ用）：{counts}"
    marks = " ".join(f"{t['index']}{t['expect']}{_mark(t)}" for t in row["turns"])
    return f"{head}：{counts}（{marks}）"


async def run_all(cases: list[Case], reps: int, ctx: RunContext, out: Output) -> Counter:
    done = out.done()
    tasks = [(c, r) for c in cases for r in range(reps) if (c.id, r) not in done]
    print(f"{len(tasks)} / {len(cases) * reps} 件（ケース×回）を実行します", file=sys.stderr)
    counts: Counter = Counter()
    semaphore = asyncio.Semaphore(ctx.concurrency)
    # 時間切れになったスレッドは止められないので、上限で枠を空け、次の件に進めるよう多めに持つ
    executor = ThreadPoolExecutor(
        max_workers=ctx.concurrency * 2 + 2, thread_name_prefix="eval-ai-chat"
    )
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
                    print(f"  {short_line(row)}", file=sys.stderr)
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


def main() -> int:
    parser = argparse.ArgumentParser(description="AIとの会話の評価を実行する")
    parser.add_argument("--flow", type=Path, default=DEFAULT_FLOW, help="結果を書くフォルダ")
    parser.add_argument("--variant", default="baseline", help="baseline か v1, v2, ...")
    parser.add_argument("--engine", default="simple", choices=ENGINES)
    parser.add_argument("--model", help="返事と確かめのモデル（既定は本番の設定）")
    parser.add_argument(
        "--prompt",
        choices=AI_CHAT_PROMPT_VERSIONS,
        help="返事の指示の版（既定は本番の設定 AI_CHAT_PROMPT）",
    )
    parser.add_argument(
        "--no-check", action="store_true", help="返事を Claude で確かめない（費用が少し減る）"
    )
    parser.add_argument("--reps", type=int, default=1, help="1件を何回実行するか")
    parser.add_argument("--cases", help="実行するケースの id（カンマ区切り。既定はすべて）")
    parser.add_argument(
        "--split", choices=SPLITS, help="train（改善用）か test（確かめ用）だけを実行する"
    )
    parser.add_argument("--concurrency", type=int, default=4)
    parser.add_argument("--timeout-s", type=float, default=600, help="1件の時間の上限（秒）")
    args = parser.parse_args()

    if not re.fullmatch(r"baseline|v\d+", args.variant):
        parser.error("--variant は baseline か v1, v2, ... にする")
    if args.reps < 1:
        parser.error("--reps は1以上にする")
    raw = load_raw()
    cases = load_cases()
    if problems := validate(cases, raw):
        print("ケースに誤りがあります：\n" + "\n".join(problems), file=sys.stderr)
        return 2
    if args.split:
        cases = [c for c in cases if c.split == args.split]
    if args.cases:
        wanted = [c.strip() for c in args.cases.split(",") if c.strip()]
        unknown = sorted(set(wanted) - {c.id for c in cases})
        if unknown:
            parser.error(f"知らないケース：{', '.join(unknown)}")
        cases = [c for c in cases if c.id in wanted]

    overrides: dict[str, Any] = (
        {"conversation_model": args.model, "judge_model": args.model} if args.model else {}
    )
    if args.prompt:
        overrides["ai_chat_prompt"] = args.prompt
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
    paid = args.engine == "simple"
    check = args.engine in CLAUDE_ENGINES and not args.no_check
    if paid:
        print(
            "Claude を使います（費用がかかります）。"
            f"認証：{'フェデレーション' if federation_configured() else '環境の API キー'}",
            file=sys.stderr,
        )

    registry._claude_client = _routed_claude_client
    ctx = RunContext(
        engine=args.engine,
        settings=settings,
        timeout_s=args.timeout_s,
        concurrency=max(1, args.concurrency),
        base_factory=base_factory,
        paid=paid,
        check=check,
        provenance={
            "engine": args.engine,
            "requested_models": {
                "reply": settings.conversation_model,
                "check": settings.judge_model if check else None,
            },
            "ai_chat_prompt": settings.ai_chat_prompt,
            "check": check,
            "check_prompt": CHECK_PROMPT_VERSION if check else None,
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
