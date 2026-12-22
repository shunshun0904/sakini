"""運営のモニタリング（AIの様子）：直近の会話から、AI の話し方・本人らしさ・判定の点数を集計する。

運営の画面（Next.js の /admin/agents）を開いたときに、
内部API（/internal/monitoring/agents）から呼ぶ。
話し方の数え方は評価セットと同じ（style_metrics.py）。会話の本文は返さず、数字と、
設定とずれた AI の一覧（会話の id と利用者の id）だけを返す。
会話が増えて遅くなったら、夜のバッチで数えて保存する形に移す（設計判断 59）。
"""

from __future__ import annotations

import re
import statistics
from collections import Counter, defaultdict
from collections.abc import Mapping, Sequence
from dataclasses import asdict
from datetime import date, datetime, timedelta
from typing import Any, Protocol
from zoneinfo import ZoneInfo

from sakini_worker import style_metrics as sm
from sakini_worker.engine.prompts import END_MARKER
from sakini_worker.persona.base import without_daily
from sakini_worker.persona.questions import option_label, questions_by_id

JST = ZoneInfo("Asia/Tokyo")
PERIODS = (7, 14, 30)
MAX_SESSIONS = 2000  # 1回に集計する会話の上限。超えたら新しい方から数える
MAX_OUTLIERS_PER_KIND = 20
LIKENESS_GROUPS = ("tone", "message_length", "emoji", "humor")
TEMPLATE_FIRST_LINE_END = "さんの代わりに話すAIです。"
DISCARDED_ERROR = "unsafe_content"  # 連絡先か指示の書き込みが見つかって破棄した会話（batch.py）


class MonitoringSource(Protocol):
    def list_sessions_since(self, start: date, limit: int) -> list[dict[str, Any]]: ...

    def list_session_messages(self, session_ids: Sequence[str]) -> list[dict[str, Any]]: ...

    def list_personas_by_id(self, persona_ids: Sequence[str]) -> list[dict[str, Any]]: ...

    def list_session_judgments(self, session_ids: Sequence[str]) -> list[dict[str, Any]]: ...

    def list_session_proposals(self, session_ids: Sequence[str]) -> list[dict[str, Any]]: ...

    def list_free_text_answers(
        self, user_ids: Sequence[str], question_ids: Sequence[str]
    ) -> list[dict[str, Any]]: ...


def today_in_japan() -> date:
    return datetime.now(JST).date()


def _camel(value: Any) -> Any:
    """dataclass の asdict の結果を、画面で使う camelCase のキーにする。"""
    if isinstance(value, dict):
        return {
            re.sub(r"_([a-z])", lambda m: m.group(1).upper(), str(k)): _camel(v)
            for k, v in value.items()
        }
    if isinstance(value, list | tuple):
        return [_camel(v) for v in value]
    return value


def agent_monitoring(source: MonitoringSource, days: int, today: date) -> dict[str, Any]:
    """直近 days 日（今日を含む）の会話を集計する。"""
    if days not in PERIODS:
        raise ValueError(f"days は {PERIODS} のどれか")
    start = today - timedelta(days=days - 1)
    sessions = source.list_sessions_since(start, MAX_SESSIONS + 1)
    capped = len(sessions) > MAX_SESSIONS
    sessions = sessions[:MAX_SESSIONS]
    done = [s for s in sessions if s.get("status") == "done"]
    done_ids = [s["id"] for s in done]

    messages = source.list_session_messages(done_ids) if done_ids else []
    judgments = source.list_session_judgments(done_ids) if done_ids else []
    proposals = source.list_session_proposals(done_ids) if done_ids else []
    persona_ids = sorted(
        {pid for s in done for pid in (s.get("persona_a_id"), s.get("persona_b_id")) if pid}
    )
    personas = {p["id"]: p for p in source.list_personas_by_id(persona_ids)} if persona_ids else {}
    user_ids = sorted({u for s in done for u in (s["user_a"], s["user_b"])})
    answers = source.list_free_text_answers(user_ids, sm.FREE_TEXT_QUESTIONS) if user_ids else []

    speakers = _speakers(done, messages, personas, _free_text_by_user(answers))
    run_dates = {s["id"]: s.get("run_date") for s in done}
    return {
        "days": days,
        "from": start.isoformat(),
        "to": today.isoformat(),
        "sessions": _session_summary(sessions, done, proposals, capped),
        "judgments": _judgment_summary(done_ids, judgments),
        "likeness": _likeness_summary(done, proposals, personas),
        "style": _style_summary(speakers),
        "outliers": _outlier_summary(speakers, run_dates),
    }


# ---------------------------------------------------------------- 会話から AI を組み立てる


def _free_text_by_user(rows: Sequence[Mapping[str, Any]]) -> dict[str, str]:
    texts: dict[str, list[str]] = defaultdict(list)
    for row in rows:
        if isinstance(row.get("answer"), str):
            texts[row["user_id"]].append(row["answer"])
    return {user: "".join(parts) for user, parts in texts.items()}


def _is_template(persona_text: str) -> bool:
    """テンプレートの人物像（persona/template.py）は「〇〇さんの代わりに話すAIです。」で始まる。"""
    return persona_text.split("\n", 1)[0].endswith(TEMPLATE_FIRST_LINE_END)


def _speakers(
    done: Sequence[Mapping[str, Any]],
    messages: Sequence[Mapping[str, Any]],
    personas: Mapping[str, Mapping[str, Any]],
    free_text: Mapping[str, str],
) -> list[sm.Speaker]:
    said: dict[tuple[str, str], list[tuple[int, str]]] = defaultdict(list)
    for m in messages:
        text = str(m.get("content") or "").replace(END_MARKER, "").strip()
        if text:
            said[(m["session_id"], m["speaker"])].append((int(m["turn"]), text))
    speakers: list[sm.Speaker] = []
    for s in done:
        persona = {
            "a": personas.get(s.get("persona_a_id") or "") or {},
            "b": personas.get(s.get("persona_b_id") or "") or {},
        }
        users = {"a": s["user_a"], "b": s["user_b"]}
        for side, other in (("a", "b"), ("b", "a")):
            lines = [text for _, text in sorted(said.get((s["id"], side), []))]
            if not lines:
                continue
            text = persona[side].get("persona_text") or ""
            # Claude の応答が使えずテンプレートの文章になったときも、生成器の名前は claude のまま
            written = persona[side].get("generator_name") == "claude" and not _is_template(text)
            speakers.append(
                sm.Speaker(
                    conversation=s["id"],
                    side=side,
                    person=users[side],
                    settings=persona[side].get("style") or {},
                    partner_settings=persona[other].get("style") or {},
                    messages=tuple(lines),
                    # 日替わりの1問の答えは本人の言葉なので、Claude が書いた文だけを見る
                    persona_text=without_daily(text) if written else None,
                    free_text=free_text.get(users[side], ""),
                )
            )
    return speakers


# ---------------------------------------------------------------- 会話と判定


def _session_summary(
    sessions: Sequence[Mapping[str, Any]],
    done: Sequence[Mapping[str, Any]],
    proposals: Sequence[Mapping[str, Any]],
    capped: bool,
) -> dict[str, Any]:
    status = Counter(s.get("status") for s in sessions)
    discarded = sum(
        1 for s in sessions if s.get("status") == "failed" and s.get("error") == DISCARDED_ERROR
    )
    return {
        "total": len(sessions),
        "done": len(done),
        "discarded": discarded,
        "failed": status["failed"] - discarded,
        "waiting": status["queued"] + status["running"],
        "proposalPairs": len({p["session_id"] for p in proposals}),
        "capped": capped,
        "limit": MAX_SESSIONS,
    }


def _judgment_summary(
    done_ids: Sequence[str], judgments: Sequence[Mapping[str, Any]]
) -> dict[str, Any]:
    scores = [float(j["score"]) for j in judgments if j.get("score") is not None]
    bins = [0] * 10
    for score in scores:
        bins[min(int(score * 10), 9)] += 1
    by_session: dict[str, list[str]] = defaultdict(list)
    for j in judgments:
        by_session[j["session_id"]].append(j.get("decision"))
    both_ok = sum(
        1
        for sid in done_ids
        if len(by_session.get(sid, [])) == 2 and all(d == "ok" for d in by_session[sid])
    )
    return {
        "count": len(scores),
        "ok": sum(1 for j in judgments if j.get("decision") == "ok"),
        "mean": statistics.fmean(scores) if scores else None,
        "histogram": [{"from": i / 10, "to": (i + 1) / 10, "count": n} for i, n in enumerate(bins)],
        "bothOk": both_ok,
        "sessions": len(done_ids),
    }


# ---------------------------------------------------------------- 本人らしさ


def _likeness_summary(
    done: Sequence[Mapping[str, Any]],
    proposals: Sequence[Mapping[str, Any]],
    personas: Mapping[str, Mapping[str, Any]],
) -> dict[str, Any]:
    sessions = {s["id"]: s for s in done}
    rated: list[tuple[int, Mapping[str, Any]]] = []
    for p in proposals:
        rating, session = p.get("likeness_rating"), sessions.get(p["session_id"])
        if rating is None or session is None:
            continue
        persona_id = (
            session.get("persona_a_id")
            if p["user_id"] == session["user_a"]
            else session.get("persona_b_id")
        )
        style = (personas.get(persona_id or "") or {}).get("style") or {}
        rated.append((int(rating), style))
    ratings = [r for r, _ in rated]
    groups: list[dict[str, Any]] = []
    for question in LIKENESS_GROUPS:
        for option in questions_by_id()[question]["options"]:
            values = [r for r, style in rated if style.get(question) == option["value"]]
            if values:
                groups.append(
                    {
                        "question": question,
                        "title": questions_by_id()[question]["label"],
                        "value": option["value"],
                        "label": option_label(question, option["value"]),
                        "count": len(values),
                        "mean": statistics.fmean(values),
                    }
                )
    return {
        "count": len(ratings),
        "mean": statistics.fmean(ratings) if ratings else None,
        "distribution": [{"rating": n, "count": ratings.count(n)} for n in range(1, 6)],
        "bySetting": groups,
    }


# ---------------------------------------------------------------- 話し方


def _style_summary(speakers: Sequence[sm.Speaker]) -> dict[str, Any]:
    common = sm.common_phrases(speakers)
    traits = sm.added_traits(speakers)
    return {
        "speakers": len(speakers),
        "people": len({s.person for s in speakers}),
        "adherence": _camel([asdict(row) for row in sm.adherence(speakers)]),
        "contrasts": _camel([asdict(row) for row in sm.contrasts(speakers)]),
        "commonPhrases": {
            "people": common.people,
            "floor": common.floor,
            "kinds": len(common.phrases),
            "messageShare": common.message_share,
            "top": [{"phrase": c, "people": n} for c, n in common.phrases[:15]],
        },
        "ownInterests": _camel(asdict(sm.own_interests(speakers))),
        "addedTraits": {
            "written": traits.written,
            "withAdded": traits.with_added,
            "wordCount": len(sm.TRAIT_WORDS),
            "top": [{"word": w, "count": n} for w, n in traits.words[:10]],
        },
    }


def _outlier_summary(
    speakers: Sequence[sm.Speaker], run_dates: Mapping[str, Any]
) -> list[dict[str, Any]]:
    """設定と大きくずれた AI を、種類ごとに（ずれの大きい順に最大20件）。"""
    by_kind: dict[str, list[sm.Outlier]] = defaultdict(list)
    for outlier in sm.outliers(speakers):
        by_kind[outlier.kind].append(outlier)
    kinds: list[dict[str, Any]] = []
    for kind, *_rest, label in sm.OUTLIER_RULES:
        found = by_kind.get(kind, [])
        kinds.append(
            {
                "kind": kind,
                "label": label,
                "count": len(found),
                "items": [
                    {
                        "sessionId": o.conversation,
                        "runDate": run_dates.get(o.conversation),
                        "side": o.side,
                        "userId": o.person,
                        "value": o.value,
                        "unit": o.unit,
                    }
                    for o in found[:MAX_OUTLIERS_PER_KIND]
                ],
            }
        )
    return kinds
