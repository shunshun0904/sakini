"""テスト用の偽の Repository（DB を使わない）。"""

import uuid
from datetime import UTC, datetime
from typing import Any

from sakini_worker.persona.base import GeneratedPersona, ProfileFacts


def complete_answers(**overrides: Any) -> dict[str, Any]:
    answers: dict[str, Any] = {
        "display_name": "ひより",
        "gender": "female",
        "seeking_gender": "male",
        "occupation": "employee",
        "marital_history": "never",
        "has_children": "none",
        "smoking": "never",
        "drinking": "sometimes",
        "holidays": "weekends",
        "interests": ["travel", "gourmet"],
        "self_intro": (
            "都内でデザインの仕事をしています。休日はカフェ巡りや美術館に行くことが多いです。"
        ),
        "partner_age_range": {"min": 28, "max": 40},
        "partner_prefectures": ["13", "14"],
        "partner_smoking": "non_smoker_only",
        "wants_children": "yes",
        "children_dealbreaker": True,
        "marriage_intent": "within_3_years",
        "life_priorities": ["family", "work"],
        "money_style": "balanced",
        "weekend_style": "both",
        "contact_frequency": "few_days",
        "housework": "discuss",
        "relationship_pace": "normal",
        "tone": "polite",
        "message_length": "medium",
        "emoji": "sometimes",
        "humor": "medium",
    }
    answers.update(overrides)
    return answers


class FakeRepository:
    def __init__(self) -> None:
        self.profiles: dict[str, ProfileFacts] = {}
        self.answers: dict[str, dict[str, Any]] = {}
        self.personas: list[dict[str, Any]] = []
        self.settings: dict[str, Any] = {"judgment_score_threshold": 0.6}

    def add_user(self, user_id: str, answers: dict[str, Any] | None = None, **profile: Any) -> None:
        self.profiles[user_id] = ProfileFacts(
            user_id=user_id,
            display_name=profile.get("display_name", "ひより"),
            gender=profile.get("gender", "female"),
            seeking_gender=profile.get("seeking_gender", "male"),
            birth_date=profile.get("birth_date", "1995-04-01"),
            prefecture=profile.get("prefecture", "13"),
        )
        self.answers[user_id] = answers if answers is not None else complete_answers()

    def get_profile(self, user_id: str) -> ProfileFacts | None:
        return self.profiles.get(user_id)

    def get_answers(self, user_id: str) -> dict[str, Any]:
        return dict(self.answers.get(user_id, {}))

    def get_active_persona(self, user_id: str) -> dict[str, Any] | None:
        for row in reversed(self.personas):
            if row["user_id"] == user_id and row["is_active"]:
                return row
        return None

    def create_persona_version(
        self, user_id: str, persona: GeneratedPersona, generator_name: str, generator_version: str
    ) -> dict[str, Any]:
        version = 1 + sum(1 for p in self.personas if p["user_id"] == user_id)
        for p in self.personas:
            if p["user_id"] == user_id:
                p["is_active"] = False
        row = {
            "id": str(uuid.uuid4()),
            "user_id": user_id,
            "version": version,
            "persona_text": persona.persona_text,
            "hard_constraints": persona.hard_constraints,
            "style": persona.style,
            "is_active": True,
            "generator_name": generator_name,
            "generator_version": generator_version,
            "created_at": datetime.now(UTC).isoformat(),
        }
        self.personas.append(row)
        return row

    def get_plan_limits(self, plan: str) -> dict[str, Any] | None:
        return {"plan": plan, "daily_sessions": 3, "max_turns": 12, "proposal_ttl_hours": 72}

    def get_setting(self, key: str) -> Any:
        return self.settings.get(key)

    def count_matching_targets(self) -> int:
        return len(self.profiles)


# ---------------------------------------------------------------------------- 日次バッチ用


def candidate_row(user_id: str, **overrides: Any) -> dict[str, Any]:
    """list_matching_candidates() の1行（既定は東京の女性、男性を希望）。"""
    row: dict[str, Any] = {
        "user_id": user_id,
        "display_name": overrides.pop("display_name", user_id),
        "gender": "female",
        "seeking_gender": "male",
        "birth_date": "1995-04-01",
        "prefecture": "13",
        "plan": "free",
        "persona_id": f"persona-{user_id}",
        "persona_text": f"{user_id}の人物像",
        "hard_constraints": {
            "age_range": {"min": 20, "max": 50},
            "prefectures": ["13", "14"],
            "smoking": "never",
            "partner_smoking": "any",
            "wants_children": "yes",
            "children_dealbreaker": False,
        },
        "style": {
            "tone": "polite",
            "interests": ["travel", "gourmet"],
            "values": {"life_priorities": ["family"], "marriage_intent": "within_3_years"},
        },
    }
    hard = overrides.pop("hard_constraints", None)
    style = overrides.pop("style", None)
    row.update(overrides)
    if hard:
        row["hard_constraints"] = {**row["hard_constraints"], **hard}
    if style:
        row["style"] = {**row["style"], **style}
    return row


class FakeBatchRepository(FakeRepository):
    """日次バッチが使う DB 関数を、DB と同じ決まりでまねる。"""

    def __init__(self) -> None:
        super().__init__()
        self.settings.update({"daily_token_limit": 10_000_000, "token_alert_ratio": 0.8})
        self.candidates: list[dict[str, Any]] = []
        self.blocks: set[tuple[str, str]] = set()
        self.sessions: list[dict[str, Any]] = []
        self.proposals: list[dict[str, Any]] = []
        self.emails: dict[str, str] = {}
        self.notifications_off: set[str] = set()
        # アプリのプッシュ通知の宛先（設計判断 102）
        self.push_tokens: dict[str, list[str]] = {}
        self.push_off: set[str] = set()
        self.deleted_push_tokens: list[str] = []
        self.expired = 0
        # 最後の更新から90日たった位置情報（消した件数と、呼ばれた回数。設計判断 118）
        self.purged_locations = 0
        self.location_purges = 0
        self.fail_complete: set[str] = set()
        self.ai_bonus: set[str] = set()
        self.stale_personas: list[str] = []
        # さがす（設計判断 122）：選んだ記録、さがすに出ていない人、保存した一覧の候補
        self.picks: list[dict[str, Any]] = []
        self.not_discoverable: set[str] = set()
        self.discover_lists: dict[str, list[str]] = {}
        self.discover_run_date: Any = None
        self.fail_picks = False
        # 事前登録の間の挙動テスト（設計判断 141）：テストの対象（架空の利用者と
        # テスト用アカウント）の候補と、架空の利用者（自動で返事をする人）
        self.test_candidates: list[dict[str, Any]] = []
        self.test_agents: set[str] = set()
        self.matches: list[tuple[str, str]] = []
        self._clock = 0

    # ---- テストの準備

    def add_candidate(self, user_id: str, **overrides: Any) -> dict[str, Any]:
        row = candidate_row(user_id, **overrides)
        self.candidates.append(row)
        self.emails[user_id] = f"{user_id}@example.com"
        return row

    def add_test_candidate(
        self, user_id: str, agent: bool = True, **overrides: Any
    ) -> dict[str, Any]:
        """挙動テストの対象を足す（agent なら架空の利用者、そうでなければテスト用アカウント）。"""
        row = candidate_row(user_id, **overrides)
        self.test_candidates.append(row)
        self.emails[user_id] = f"{user_id}@example.com"
        if agent:
            self.test_agents.add(user_id)
        return row

    def add_session(self, user_a: str, user_b: str, **fields: Any) -> dict[str, Any]:
        self._clock += 1
        row = {
            "id": str(uuid.uuid4()),
            "user_a": user_a,
            "user_b": user_b,
            "persona_a_id": None,
            "persona_b_id": None,
            "engine_name": "mock",
            "engine_version": "0.1.0",
            "status": "queued",
            "attempt": 0,
            "run_date": "2026-11-24",
            "token_usage": {},
            "error": None,
            "started_at": None,
            "created_at": self._clock,
            "messages": [],
            "judgments": [],
        }
        row.update(fields)
        self.sessions.append(row)
        return row

    def add_pick(
        self, picker: str, target: str, created_at: str = "2026-11-24T10:00:00+09:00"
    ) -> dict[str, Any]:
        row = {
            "id": f"pick-{len(self.picks) + 1}",
            "picker_id": picker,
            "target_id": target,
            "status": "queued",
            "session_id": None,
            "created_at": created_at,
        }
        self.picks.append(row)
        return row

    def pick(self, picker: str, target: str) -> dict[str, Any]:
        return next(p for p in self.picks if p["picker_id"] == picker and p["target_id"] == target)

    def session_between(self, x: str, y: str) -> dict[str, Any] | None:
        key = tuple(sorted((x, y)))
        for s in self.sessions:
            if tuple(sorted((s["user_a"], s["user_b"]))) == key:
                return s
        return None

    # ---- Repository の日次バッチ用メソッド

    def expire_proposals(self) -> int:
        return self.expired

    def purge_stale_locations(self) -> int:
        self.location_purges += 1
        return self.purged_locations

    def list_matching_candidates(self) -> list[dict[str, Any]]:
        return [dict(row) for row in self.candidates]

    def list_test_matching_candidates(self) -> list[dict[str, Any]]:
        return [dict(row) for row in self.test_candidates]

    def list_test_agent_pending_proposals(self) -> list[dict[str, Any]]:
        return [
            {"proposal_id": p["proposal_id"], "user_id": p["user_id"]}
            for p in self.proposals
            if p["user_id"] in self.test_agents and p.get("status", "pending") == "pending"
        ]

    def respond_to_proposal(
        self, proposal_id: str, user_id: str, accept: bool, likeness_rating: int
    ) -> dict[str, Any] | None:
        """DB の respond_to_proposal と同じ決まり（双方がいいねなら本マッチング）。"""
        row = next(p for p in self.proposals if p["proposal_id"] == proposal_id)
        assert row["user_id"] == user_id
        assert 1 <= likeness_rating <= 5
        row.update(status="accepted" if accept else "declined", likeness_rating=likeness_rating)
        match_id = None
        if accept:
            other = next(
                (
                    p
                    for p in self.proposals
                    if p["user_id"] == row["counterpart_id"]
                    and p["counterpart_id"] == user_id
                    and p.get("status") == "accepted"
                ),
                None,
            )
            if other is not None:
                self.matches.append((user_id, row["counterpart_id"]))
                match_id = f"match-{len(self.matches)}"
        return {
            "status": row["status"],
            "match_id": match_id,
            "counterpart_id": row["counterpart_id"],
        }

    def list_excluded_pairs(self) -> list[tuple[str, str]]:
        pairs = {tuple(sorted(b)) for b in self.blocks}
        pairs |= {tuple(sorted((s["user_a"], s["user_b"]))) for s in self.sessions}
        return [(x, y) for x, y in pairs]

    def list_ai_bonus_users(self, now: Any) -> set[str]:
        return set(self.ai_bonus)

    def list_stale_personas(self, limit: int) -> list[str]:
        return self.stale_personas[:limit]

    def list_session_load(self, run_date: Any) -> list[dict[str, Any]]:
        day = run_date.isoformat()
        return [
            {"id": s["id"], "user_a": s["user_a"], "user_b": s["user_b"]}
            for s in self.sessions
            if s["run_date"] == day or s["status"] == "queued"
        ]

    def create_agent_sessions(self, rows: list[dict[str, Any]]) -> int:
        created = 0
        for row in rows:
            if self.session_between(row["user_a"], row["user_b"]):
                continue
            self.add_session(
                row["user_a"],
                row["user_b"],
                persona_a_id=row.get("persona_a_id"),
                persona_b_id=row.get("persona_b_id"),
                engine_name=row["engine_name"],
                engine_version=row["engine_version"],
                run_date=row["run_date"],
            )
            created += 1
        return created

    def list_queued_picks(self) -> list[dict[str, Any]]:
        if self.fail_picks:
            raise RuntimeError("picks are unavailable")
        return [
            {
                "id": p["id"],
                "picker_id": p["picker_id"],
                "target_id": p["target_id"],
                "created_at": p["created_at"],
                "target_discoverable": p["target_id"] not in self.not_discoverable,
            }
            for p in self.picks
            if p["status"] == "queued"
        ]

    def schedule_picks(self, rows: list[dict[str, Any]]) -> int:
        created = 0
        for row in rows:
            pair = {row["user_a"], row["user_b"]}
            blocked = any(set(b) == pair for b in self.blocks)
            session = None
            if not blocked and not self.session_between(row["user_a"], row["user_b"]):
                session = self.add_session(
                    row["user_a"],
                    row["user_b"],
                    persona_a_id=row.get("persona_a_id"),
                    persona_b_id=row.get("persona_b_id"),
                    engine_name=row["engine_name"],
                    engine_version=row["engine_version"],
                    run_date=row["run_date"],
                )
                created += 1
            for p in self.picks:
                if p["id"] in row["pick_ids"] and p["status"] == "queued":
                    p["status"] = "scheduled" if session else "skipped"
                    p["session_id"] = session["id"] if session else None
        return created

    def skip_picks(self, pick_ids: Any) -> int:
        skipped = 0
        for p in self.picks:
            if p["id"] in pick_ids and p["status"] == "queued":
                p["status"] = "skipped"
                skipped += 1
        return skipped

    def prune_picks(self) -> int:
        return 0

    def save_discover_lists(self, run_date: Any, lists: Any) -> int:
        self.discover_run_date = run_date
        self.discover_lists = {user_id: list(ids) for user_id, ids in lists.items()}
        return len(self.discover_lists)

    def list_queued_sessions(self, limit: int = 5000) -> list[dict[str, Any]]:
        queued = sorted(
            (s for s in self.sessions if s["status"] == "queued"), key=lambda s: s["created_at"]
        )
        return [dict(s) for s in queued[:limit]]

    def _find(self, session_id: str) -> dict[str, Any]:
        return next(s for s in self.sessions if s["id"] == session_id)

    def claim_session(
        self,
        session_id: str,
        attempt: int,
        run_date: Any,
        persona_a_id: str,
        persona_b_id: str,
        engine_name: str,
        engine_version: str,
    ) -> bool:
        s = self._find(session_id)
        if s["status"] != "queued":
            return False
        s.update(
            status="running",
            attempt=attempt,
            run_date=run_date.isoformat(),
            persona_a_id=persona_a_id,
            persona_b_id=persona_b_id,
            engine_name=engine_name,
            engine_version=engine_version,
            started_at=datetime.now(UTC),
            error=None,
        )
        return True

    def release_session(
        self,
        session_id: str,
        status: str,
        error: str,
        token_usage: dict[str, Any] | None = None,
        attempt: int | None = None,
    ) -> None:
        s = self._find(session_id)
        if s["status"] != "running":
            return
        s.update(status=status, error=error)
        if attempt is not None:
            s["attempt"] = attempt
        if token_usage:
            s["token_usage"] = token_usage

    def delete_queued_sessions(self, session_ids: Any) -> None:
        ids = set(session_ids)
        self.sessions = [
            s for s in self.sessions if not (s["id"] in ids and s["status"] == "queued")
        ]

    def reset_stale_sessions(self, started_before: datetime, max_attempts: int) -> int:
        count = 0
        for s in self.sessions:
            if s["status"] == "running" and s["started_at"] and s["started_at"] < started_before:
                s.update(
                    status="failed" if s["attempt"] >= max_attempts else "queued", error="stale"
                )
                count += 1
        return count

    def complete_agent_session(
        self,
        session_id: str,
        messages: list[dict[str, Any]],
        judgments: list[dict[str, Any]],
        token_usage: dict[str, Any],
        create_proposals: bool,
        ttl_hours: int,
    ) -> list[dict[str, Any]]:
        if session_id in self.fail_complete:
            raise RuntimeError("database is unavailable")
        s = self._find(session_id)
        if s["status"] == "done":
            raise RuntimeError("session already completed")
        s.update(status="done", messages=messages, judgments=judgments, token_usage=token_usage)
        blocked = (s["user_a"], s["user_b"]) in self.blocks or (
            s["user_b"],
            s["user_a"],
        ) in self.blocks
        if not create_proposals or blocked:
            return []
        rows = []
        for user, other in ((s["user_a"], s["user_b"]), (s["user_b"], s["user_a"])):
            row = {
                "proposal_id": str(uuid.uuid4()),
                "user_id": user,
                "counterpart_id": other,
                "ttl_hours": ttl_hours,
                "status": "pending",
            }
            self.proposals.append(row)
            rows.append({k: row[k] for k in ("proposal_id", "user_id", "counterpart_id")})
        return rows

    def tokens_used_on(self, run_date: Any) -> int:
        day = run_date.isoformat()
        return sum(
            int(s["token_usage"].get("total_tokens") or 0)
            for s in self.sessions
            if s["run_date"] == day
        )

    def get_notification_targets(self, user_ids: Any) -> list[Any]:
        from sakini_worker.repository import NotificationTarget

        names = {c["user_id"]: c["display_name"] for c in self.candidates}
        return [
            NotificationTarget(user_id=u, email=self.emails[u], display_name=names.get(u, ""))
            for u in sorted(set(user_ids))
            if u in self.emails and u not in self.notifications_off
        ]

    def list_push_targets(self, user_ids: Any) -> list[tuple[str, str]]:
        """プッシュ通知の宛先（push_tokens に入れた人の分。設定をオフにした人は除く）。"""
        return [
            (u, token)
            for u in sorted(set(user_ids))
            if u not in self.push_off
            for token in self.push_tokens.get(u, [])
        ]

    def delete_push_tokens(self, tokens: Any) -> int:
        gone = set(tokens)
        self.deleted_push_tokens += sorted(gone)
        for u, owned in self.push_tokens.items():
            self.push_tokens[u] = [t for t in owned if t not in gone]
        return len(gone)


# ---------------------------------------------------------------------------- 運営のモニタリング用


class FakeMonitoringSource:
    """monitoring.MonitoringSource の偽物（テストで行を直接入れる）。"""

    def __init__(self) -> None:
        self.sessions: list[dict[str, Any]] = []
        self.messages: list[dict[str, Any]] = []
        self.personas: list[dict[str, Any]] = []
        self.judgments: list[dict[str, Any]] = []
        self.proposals: list[dict[str, Any]] = []
        self.answers: list[dict[str, Any]] = []

    def add_persona(self, persona_id: str, user_id: str, **fields: Any) -> None:
        self.personas.append(
            {
                "id": persona_id,
                "user_id": user_id,
                "style": fields.get("style", {}),
                "persona_text": fields.get("persona_text", f"{user_id}の人物像"),
                "generator_name": fields.get("generator_name", "claude"),
            }
        )

    def add_session(
        self, session_id: str, user_a: str, user_b: str, run_date: str, **fields: Any
    ) -> None:
        self.sessions.append(
            {
                "id": session_id,
                "user_a": user_a,
                "user_b": user_b,
                "persona_a_id": fields.get("persona_a_id", f"persona-{user_a}"),
                "persona_b_id": fields.get("persona_b_id", f"persona-{user_b}"),
                "status": fields.get("status", "done"),
                "error": fields.get("error"),
                "run_date": run_date,
            }
        )
        for turn, (speaker, content) in enumerate(fields.get("messages", [])):
            self.messages.append(
                {"session_id": session_id, "turn": turn, "speaker": speaker, "content": content}
            )
        for side, (decision, score) in fields.get("judgments", {}).items():
            self.judgments.append(
                {"session_id": session_id, "side": side, "decision": decision, "score": score}
            )

    def list_sessions_since(self, start: Any, limit: int) -> list[dict[str, Any]]:
        rows = [s for s in self.sessions if s["run_date"] >= start.isoformat()]
        rows.sort(key=lambda s: s["run_date"], reverse=True)
        return rows[:limit]

    def list_session_messages(self, session_ids: Any) -> list[dict[str, Any]]:
        return [m for m in self.messages if m["session_id"] in set(session_ids)]

    def list_personas_by_id(self, persona_ids: Any) -> list[dict[str, Any]]:
        return [p for p in self.personas if p["id"] in set(persona_ids)]

    def list_session_judgments(self, session_ids: Any) -> list[dict[str, Any]]:
        return [j for j in self.judgments if j["session_id"] in set(session_ids)]

    def list_session_proposals(self, session_ids: Any) -> list[dict[str, Any]]:
        return [p for p in self.proposals if p["session_id"] in set(session_ids)]

    def list_free_text_answers(self, user_ids: Any, question_ids: Any) -> list[dict[str, Any]]:
        return [
            a
            for a in self.answers
            if a["user_id"] in set(user_ids) and a["question_id"] in set(question_ids)
        ]
