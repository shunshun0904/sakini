"""テスト用の偽の Repository（DB を使わない）。"""

import uuid
from datetime import UTC, date, datetime, timedelta
from typing import Any
from zoneinfo import ZoneInfo

from sakini_worker.engine.base import CONCERN_CATEGORIES, NOTIFY_ONLY_CONCERNS
from sakini_worker.persona.base import GeneratedPersona, ProfileFacts
from sakini_worker.talk_schedule import TalkSchedule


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
        self.voice_requests: dict[str, list[str]] = {}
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

    def get_voice_requests(self, user_id: str) -> list[str]:
        return list(self.voice_requests.get(user_id, []))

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
        # 1晩に新しく始める会話は2組、3晩×1晩6発言（設計判断 197）
        return {
            "plan": plan,
            "daily_sessions": 2,
            "max_turns": 12,
            "proposal_ttl_hours": 72,
            "max_pending_proposals": 5,
            "talk_days": 3,
            "turns_per_day": 6,
        }

    def get_setting(self, key: str) -> Any:
        return self.settings.get(key)

    def count_matching_targets(self) -> int:
        return len(self.profiles)


# ---------------------------------------------------------------------------- 日次バッチ用

JST = ZoneInfo("Asia/Tokyo")
# 日次バッチを動かす時刻（毎晩1時ごろ。その日の6時から翌1時までに、その晩の発言を見せる。
# 設計判断 197）
BATCH_NOW = datetime(2026, 11, 24, 1, 0, tzinfo=JST)


def _has_blocking(flags: Any, judgments: Any) -> bool:
    """見せてはいけない内容（知らせるだけの種類のほか）があるか
    （DB の private.has_blocking_flags）。"""
    found = [f.get("category") for f in flags or []]
    found += [c.get("category") for j in judgments or [] for c in j.get("concerns") or []]
    return any(c in CONCERN_CATEGORIES and c not in NOTIFY_ONLY_CONCERNS for c in found)


def _sum_usage(a: dict[str, Any], b: dict[str, Any] | None) -> dict[str, Any]:
    total = dict(a)
    for key, value in (b or {}).items():
        if isinstance(value, int | float):
            total[key] = total.get(key, 0) + value
    return total


def _jst_at(day: date, hour: int) -> datetime:
    return datetime(day.year, day.month, day.day, hour, tzinfo=JST)


def _at(value: str | None) -> datetime | None:
    return datetime.fromisoformat(value) if value else None


def _turn(message: dict[str, Any]) -> int:
    return int(message["turn"])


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


# talk_participant が返す、話す人の情報（日次バッチの候補と同じ形）
PARTICIPANT_KEYS = (
    "user_id",
    "display_name",
    "gender",
    "seeking_gender",
    "birth_date",
    "prefecture",
    "plan",
    "persona_text",
    "hard_constraints",
    "style",
)


class FakeBatchRepository(FakeRepository):
    """日次バッチが使う DB 関数を、DB と同じ決まりでまねる（いまの時刻は now）。"""

    def __init__(self) -> None:
        super().__init__()
        self.settings.update({"daily_token_limit": 10_000_000, "token_alert_ratio": 0.8})
        self.now = BATCH_NOW
        self.candidates: list[dict[str, Any]] = []
        # 話す人（今夜の候補でない人を含む。続きの会話の話す人に使う）と、いま話を続けられない人
        # （利用停止・退会・本人確認のやり直し中など。DB の talk_participant が null を返す）
        self.people: dict[str, dict[str, Any]] = {}
        self.unavailable: set[str] = set()
        self.blocks: set[tuple[str, str]] = set()
        self.sessions: list[dict[str, Any]] = []
        self.proposals: list[dict[str, Any]] = []
        # 記録した不適切な内容（conversation_flags）と、晩ごとに使ったトークン（private.talk_usage）
        self.flags: list[dict[str, Any]] = []
        self.talk_usage: list[dict[str, Any]] = []
        self.fail_save: set[str] = set()
        # 最後の更新から90日たった位置情報（消した件数と、呼ばれた回数。設計判断 118）
        self.purged_locations = 0
        self.location_purges = 0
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
        self.people[user_id] = row
        return row

    def add_test_candidate(
        self, user_id: str, agent: bool = True, **overrides: Any
    ) -> dict[str, Any]:
        """挙動テストの対象を足す（agent なら架空の利用者、そうでなければテスト用アカウント）。"""
        row = candidate_row(user_id, **overrides)
        self.test_candidates.append(row)
        self.people[user_id] = row
        if agent:
            self.test_agents.add(user_id)
        return row

    def stop_candidate(self, user_id: str) -> None:
        """今夜の候補から外す（お休み中など）。話す人としては残る（途中の会話は続く）。"""
        self.candidates = [c for c in self.candidates if c["user_id"] != user_id]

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
            "finished_at": None,
            "created_at": self._clock,
            # 数晩の会話（設計判断 197）。turns_per_day が null なのは、
            # まだ始めていないか、前の流れの会話
            "talk_days": 1,
            "turns_per_day": None,
            "days_done": 0,
            "last_talk_on": None,
            "talk_started_on": None,
            "ended_reason": None,
            "proposal_ttl_hours": None,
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

    def proposals_of(self, session: dict[str, Any]) -> list[dict[str, Any]]:
        return [p for p in self.proposals if p["session_id"] == session["id"]]

    def _find(self, session_id: str) -> dict[str, Any]:
        return next(s for s in self.sessions if s["id"] == session_id)

    def _blocked(self, x: str, y: str) -> bool:
        return (x, y) in self.blocks or (y, x) in self.blocks

    def _schedule(self) -> TalkSchedule:
        return TalkSchedule.from_setting(self.settings.get("talk_schedule"))

    def _usage(self, s: dict[str, Any], day: int, outcome: str, usage: dict[str, Any]) -> None:
        self.talk_usage.append(
            {
                "session_id": s["id"],
                "day": day,
                "run_date": s["run_date"],
                "outcome": outcome,
                "token_usage": dict(usage),
            }
        )
        s["token_usage"] = _sum_usage(s["token_usage"], usage)

    def _record_flags(self, s: dict[str, Any], flags: list[dict[str, Any]]) -> None:
        for f in flags:
            if f.get("speaker") in ("a", "b") and f.get("category") in CONCERN_CATEGORIES:
                user = s["user_a"] if f["speaker"] == "a" else s["user_b"]
                self.flags.append({**f, "session_id": s["id"], "flagged_user_id": user})

    # ---- Repository の日次バッチ用メソッド

    def expire_proposals(self) -> int:
        expired = 0
        for p in self.proposals:
            talking = self._find(p["session_id"])["status"] in ("running", "talking")
            if p["status"] == "pending" and p["expires_at"] < self.now and not talking:
                p["status"] = "expired"
                expired += 1
        return expired

    def purge_stale_locations(self) -> int:
        self.location_purges += 1
        return self.purged_locations

    def _awaiting(self, user_id: str) -> int:
        """返事を待っている AIマッチングの数（まだ本人に見えていないものも数える。DB と同じ）。"""
        return sum(
            1
            for p in self.proposals
            if p["user_id"] == user_id and p["status"] == "pending" and p["expires_at"] > self.now
        )

    def list_matching_candidates(self) -> list[dict[str, Any]]:
        return [
            {**row, "pending_proposals": row.get("pending_proposals", 0) + self._awaiting(uid)}
            for row in self.candidates
            if (uid := row["user_id"]) not in self.unavailable
        ]

    def list_test_matching_candidates(self) -> list[dict[str, Any]]:
        return [
            {**row, "pending_proposals": row.get("pending_proposals", 0) + self._awaiting(uid)}
            for row in self.test_candidates
            if (uid := row["user_id"]) not in self.unavailable
        ]

    def list_test_agent_pending_proposals(self) -> list[dict[str, Any]]:
        return [
            {"proposal_id": p["proposal_id"], "user_id": p["user_id"]}
            for p in self.proposals
            if p["user_id"] in self.test_agents
            and p["status"] == "pending"
            and p["expires_at"] > self.now
            and (p["opens_at"] is None or p["opens_at"] <= self.now)
            and (p["likes_from"] is None or p["likes_from"] <= self.now)
        ]

    def respond_to_proposal(
        self, proposal_id: str, user_id: str, accept: bool, likeness_rating: int
    ) -> dict[str, Any] | None:
        """DB の respond_to_proposal と同じ決まり（いいねは受け付け始めてから。双方がいいねなら
        本マッチングになり、AI どうしの会話を止める）。"""
        row = next(p for p in self.proposals if p["proposal_id"] == proposal_id)
        assert row["user_id"] == user_id
        assert 1 <= likeness_rating <= 5
        if row["opens_at"] is not None and row["opens_at"] > self.now:
            raise LookupError("proposal not found")
        assert row["status"] == "pending", "proposal already answered"
        session = self._find(row["session_id"])
        if row["expires_at"] < self.now and session["status"] not in ("running", "talking"):
            row["status"] = "expired"
            return {"status": "expired", "match_id": None, "counterpart_id": row["counterpart_id"]}
        if accept and row["likes_from"] is not None and row["likes_from"] > self.now:
            raise PermissionError("likes are not open yet")
        row.update(status="accepted" if accept else "declined", likeness_rating=likeness_rating)
        match_id = None
        if accept:
            other = next(
                p
                for p in self.proposals
                if p["session_id"] == row["session_id"] and p["user_id"] == row["counterpart_id"]
            )
            if other["status"] == "accepted" and not self._blocked(user_id, row["counterpart_id"]):
                self.matches.append((user_id, row["counterpart_id"]))
                match_id = f"match-{len(self.matches)}"
                self._end_talk(session["id"], "matched", expire=False)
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
        """今日の毎晩の枠に数える会話（まだ始めていない会話と、今日作った会話。続きの晩は数えない）。"""
        day = run_date.isoformat()
        return [
            {"id": s["id"], "user_a": s["user_a"], "user_b": s["user_b"]}
            for s in self.sessions
            if s["status"] == "queued"
            or (s["run_date"] == day and s["talk_started_on"] in (None, day))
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
            blocked = self._blocked(row["user_a"], row["user_b"])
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

    def delete_queued_sessions(self, session_ids: Any) -> None:
        ids = set(session_ids)
        self.sessions = [
            s for s in self.sessions if not (s["id"] in ids and s["status"] == "queued")
        ]

    def reset_stale_sessions(self, started_before: datetime, max_attempts: int) -> int:
        count = 0
        for s in self.sessions:
            if s["status"] != "running" or not s["started_at"] or s["started_at"] >= started_before:
                continue
            count += 1
            s["error"] = "stale"
            if s["days_done"] == 0:
                s["status"] = "failed" if s["attempt"] >= max_attempts else "queued"
            elif s["attempt"] >= max_attempts:
                self._end_talk(s["id"], "failed", expire=False)
            else:
                s["status"] = "talking"
        return count

    def _participant(self, user_id: str, persona_id: str | None) -> dict[str, Any] | None:
        person = self.people.get(user_id)
        if person is None or user_id in self.unavailable:
            return None
        return {**{k: person[k] for k in PARTICIPANT_KEYS}, "persona_id": persona_id}

    def list_talks_to_continue(self, run_date: date, limit: int = 5000) -> list[dict[str, Any]]:
        day = run_date.isoformat()
        talks = sorted(
            (s for s in self.sessions if s["status"] == "talking" and s["last_talk_on"] < day),
            key=lambda s: (s["last_talk_on"], s["created_at"]),
        )
        return [
            {
                "session_id": s["id"],
                "user_a": s["user_a"],
                "user_b": s["user_b"],
                "attempt": s["attempt"],
                "days_done": s["days_done"],
                "talk_days": s["talk_days"],
                "turns_per_day": s["turns_per_day"],
                "last_talk_on": s["last_talk_on"],
                "a": self._participant(s["user_a"], s["persona_a_id"]),
                "b": self._participant(s["user_b"], s["persona_b_id"]),
            }
            for s in talks[:limit]
        ]

    def claim_new_talk(
        self,
        session_id: str,
        attempt: int,
        run_date: date,
        persona_a_id: str,
        persona_b_id: str,
        engine_name: str,
        engine_version: str,
        talk_days: int,
        turns_per_day: int,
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
            talk_days=talk_days,
            turns_per_day=turns_per_day,
            started_at=self.now,
            finished_at=None,
            error=None,
        )
        return True

    def claim_talk_night(
        self, session_id: str, attempt: int, run_date: date, engine_name: str, engine_version: str
    ) -> bool:
        s = self._find(session_id)
        if s["status"] != "talking" or s["last_talk_on"] >= run_date.isoformat():
            return False
        s.update(
            status="running",
            attempt=attempt,
            run_date=run_date.isoformat(),
            engine_name=engine_name,
            engine_version=engine_version,
            started_at=self.now,
            error=None,
        )
        return True

    def list_talk_messages(self, session_id: str) -> list[dict[str, Any]]:
        return [
            {
                "turn": m["turn"],
                "speaker": m["speaker"],
                "content": m["content"],
                "visible_at": m["visible_at"].isoformat() if m["visible_at"] else None,
            }
            for m in sorted(self._find(session_id)["messages"], key=lambda m: m["turn"])
        ]

    def save_talk_day(
        self,
        session_id: str,
        day: int,
        messages: list[dict[str, Any]],
        token_usage: dict[str, Any],
        ttl_hours: int,
        flags: list[dict[str, Any]],
        judgments: list[dict[str, Any]] | None,
    ) -> dict[str, Any]:
        if session_id in self.fail_save:
            raise RuntimeError("database is unavailable")
        if not 1 <= day <= 14 or ttl_hours <= 0 or not messages:
            raise ValueError("invalid night")
        if _has_blocking(flags, judgments):
            raise ValueError("conversations with blocking flags must be withheld")
        s = self._find(session_id)
        if s["status"] != "running" or s["turns_per_day"] is None or s["days_done"] != day - 1:
            self._usage(s, day, "skipped", token_usage)
            return {"saved": False, "status": s["status"]}
        if day == 1 and self._blocked(s["user_a"], s["user_b"]):
            self._usage(s, day, "skipped", token_usage)
            s.update(status="done", ended_reason="blocked", finished_at=self.now)
            return {"saved": False, "status": "done"}

        # 発言の順に見える時刻が進み、前の晩の発言より後に続く
        if any(not m.get("visible_at") for m in messages):
            raise ValueError("visible_at must follow the turn order")
        times = [datetime.fromisoformat(m["visible_at"]) for m in sorted(messages, key=_turn)]
        if times != sorted(times):
            raise ValueError("visible_at must follow the turn order")
        shown = [m["visible_at"] for m in s["messages"] if m["visible_at"]]
        last_turn = max((m["turn"] for m in s["messages"]), default=-1)
        if (shown and times[0] < max(shown)) or min(_turn(m) for m in messages) <= last_turn:
            raise ValueError("messages must follow the previous nights")

        s["messages"] += [
            {
                "turn": m["turn"],
                "speaker": m["speaker"],
                "content": m["content"],
                "day": day,
                "visible_at": _at(m["visible_at"]),
            }
            for m in messages
        ]
        self._record_flags(s, flags)
        final = day >= s["talk_days"]
        run_date = date.fromisoformat(s["run_date"])
        s.update(
            days_done=day,
            last_talk_on=s["run_date"],
            talk_started_on=s["talk_started_on"] or s["run_date"],
            proposal_ttl_hours=ttl_hours,
            attempt=0,
            error=None,
            status="done" if final else "talking",
            ended_reason="completed" if final else None,
            finished_at=self.now if final else None,
        )
        self._usage(s, day, "saved", token_usage)

        schedule = self._schedule()
        expires = _jst_at(
            run_date + timedelta(days=s["talk_days"] - day + 1), schedule.quiet_start_hour
        ) + timedelta(hours=ttl_hours)
        if day == 1:
            likes_from = _jst_at(
                run_date + timedelta(days=schedule.likes_open_day - 1), schedule.quiet_end_hour
            )
            for user, other in ((s["user_a"], s["user_b"]), (s["user_b"], s["user_a"])):
                self.proposals.append(
                    {
                        "proposal_id": str(uuid.uuid4()),
                        "session_id": s["id"],
                        "user_id": user,
                        "counterpart_id": other,
                        "status": "pending",
                        "expires_at": expires,
                        "opens_at": times[0],
                        "likes_from": likes_from,
                        "talk_ends_at": None,
                        "compatibility": None,
                    }
                )
        elif not final:
            for p in self.proposals_of(s):
                if p["status"] == "pending":
                    p["expires_at"] = max(p["expires_at"], expires)

        if final:
            end = max(m["visible_at"] for m in s["messages"] if m["visible_at"])
            compatibility = None
            if judgments:
                s["judgments"] = [{**j, "visible_at": end} for j in judgments]
                for j in judgments:
                    other = "b" if j["side"] == "a" else "a"
                    self._record_flags(s, [{**c, "speaker": other} for c in j["concerns"]])
                compatibility = round(sum(j["score"] for j in judgments) / len(judgments), 3)
            for p in self.proposals_of(s):
                p.update(talk_ends_at=end, compatibility=compatibility)
                if p["status"] == "pending":
                    p["expires_at"] = end + timedelta(hours=ttl_hours)
        return {"saved": True, "status": "done" if final else "talking"}

    def withhold_talk_day(
        self,
        session_id: str,
        day: int,
        messages: list[dict[str, Any]],
        token_usage: dict[str, Any],
        flags: list[dict[str, Any]],
    ) -> dict[str, Any]:
        if not 1 <= day <= 14 or not messages:
            raise ValueError("invalid night")
        if not _has_blocking(flags, None):
            raise ValueError("flags must include a blocking category")
        s = self._find(session_id)
        if s["status"] != "running" or s["turns_per_day"] is None or s["days_done"] != day - 1:
            self._usage(s, day, "skipped", token_usage)
            return {"withheld": False, "status": s["status"]}
        last_turn = max((m["turn"] for m in s["messages"]), default=-1)
        if min(m["turn"] for m in messages) <= last_turn:
            raise ValueError("messages must follow the previous nights")
        s["messages"] += [
            {
                "turn": m["turn"],
                "speaker": m["speaker"],
                "content": m["content"],
                "day": day,
                "visible_at": None,
            }
            for m in messages
        ]
        self._record_flags(s, flags)
        s.update(
            days_done=day,
            last_talk_on=s["run_date"],
            talk_started_on=s["talk_started_on"] or s["run_date"],
            attempt=0,
            error=None,
        )
        self._usage(s, day, "withheld", token_usage)
        self._end_talk(session_id, "flagged", expire=True)
        return {"withheld": True, "status": "done"}

    def release_talk(
        self,
        session_id: str,
        error: str,
        token_usage: dict[str, Any] | None = None,
        give_up: bool = False,
        attempt: int | None = None,
    ) -> str:
        s = self._find(session_id)
        self._usage(
            s, min(s["days_done"] + 1, 14), "failed" if give_up else "retry", token_usage or {}
        )
        if s["status"] != "running":
            return s["status"]
        s["error"] = error[:500]
        if attempt is not None:
            s["attempt"] = attempt
        if s["days_done"] == 0:
            s["status"] = "failed" if give_up else "queued"
            if give_up:
                s["finished_at"] = self.now
        elif give_up:
            self._end_talk(session_id, "failed", expire=False)
        else:
            s["status"] = "talking"
        return s["status"]

    def end_talk(self, session_id: str, reason: str) -> bool:
        if reason not in ("unavailable", "failed"):
            raise ValueError("reason must be unavailable or failed")
        return self._end_talk(session_id, reason, expire=reason == "unavailable")

    def _end_talk(self, session_id: str, reason: str, expire: bool) -> bool:
        """DB の private.end_talk：まだ見えていない発言と AIの感想を消し、
        見えている所までで終える。"""
        s = self._find(session_id)
        if s["turns_per_day"] is None:
            return False
        future = [m for m in s["messages"] if m["visible_at"] and m["visible_at"] > self.now]
        if s["status"] not in ("running", "talking") and not (s["status"] == "done" and future):
            return False
        s["messages"] = [m for m in s["messages"] if m not in future]
        s["judgments"] = [j for j in s["judgments"] if j["visible_at"] <= self.now]
        shown = [m["visible_at"] for m in s["messages"] if m["visible_at"]]
        s.update(status="done", ended_reason=reason, finished_at=self.now)
        if not shown:
            self.proposals = [p for p in self.proposals if p["session_id"] != session_id]
            return True
        end = max(shown)
        for p in self.proposals_of(s):
            p["talk_ends_at"] = end
            if not s["judgments"]:
                p["compatibility"] = None
            if p["status"] == "pending":
                if expire:
                    p["status"] = "expired"
                else:
                    p["expires_at"] = end + timedelta(hours=s["proposal_ttl_hours"] or 72)
        return True

    def tokens_used_on(self, run_date: Any) -> int:
        day = run_date.isoformat()
        legacy = sum(
            int(s["token_usage"].get("total_tokens") or 0)
            for s in self.sessions
            if s["run_date"] == day and s["turns_per_day"] is None
        )
        nights = sum(
            int(u["token_usage"].get("total_tokens") or 0)
            for u in self.talk_usage
            if u["run_date"] == day
        )
        return legacy + nights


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
