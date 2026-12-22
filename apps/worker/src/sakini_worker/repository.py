"""DB へのアクセス（Supabase の Data API を service role の secret キーで呼ぶ）。

secret キーは RLS を越えるため、このワーカーとNext.jsのサーバー側にだけ置く。
テストでは同じメソッドを持つ偽物（tests/fakes.py）に差し替える。
"""

from collections.abc import Iterator, Mapping, Sequence
from dataclasses import dataclass
from datetime import UTC, date, datetime, timedelta
from typing import Any, Protocol

import httpx

from sakini_worker.google_play import GooglePlayRecord, GooglePlayReward
from sakini_worker.persona.base import GeneratedPersona, ProfileFacts


class RepositoryError(RuntimeError):
    pass


@dataclass(frozen=True)
class RenewalReminder:
    """3・6・12か月のプランの更新の前のお知らせ1通（設計判断 133）。

    DB 関数 claim_renewal_reminders の1行。
    """

    user_id: str
    email: str
    plan_months: int
    current_period_end: str
    provider: str


@dataclass(frozen=True)
class MessageNotification:
    """未読のメッセージを知らせる1通（DB 関数 claim_message_notifications の1行）。"""

    match_id: str
    recipient_id: str
    email: str
    recipient_name: str
    counterpart_name: str
    unread_count: int
    notified_at: str
    # メールを送ってよいか（メールの通知を止めた人には送らない）と、アプリのプッシュ通知の宛先
    # （プッシュ通知を使うときだけ。設計判断 102）
    email_enabled: bool = True
    push_tokens: tuple[str, ...] = ()


@dataclass(frozen=True)
class TalkNotification:
    """AIマッチングの始まり（start）か、AI どうしの会話の終わり（end）の知らせ1件（設計判断 197）。

    DB 関数 claim_talk_notifications の1行（提案ごと）。
    """

    kind: str  # start・end
    proposal_id: str
    recipient_id: str
    email: str
    recipient_name: str
    likes_from: str | None  # いいねを受け付け始める時刻
    expires_at: str | None  # 返事の期限（始まりのときは見込み）
    notified_at: str
    # メールを送ってよいかと、アプリのプッシュ通知の宛先（プッシュ通知を使うときだけ）
    email_enabled: bool = True
    push_tokens: tuple[str, ...] = ()


@dataclass(frozen=True)
class TalkProgressPush:
    """AI どうしの会話の途中を知らせるプッシュ通知1通（1人1日1通まで。設計判断 197）。

    DB 関数 claim_talk_progress_pushes の1行。proposal_id は、いちばん新しく発言が見えた会話の提案。
    talks は、その日に発言が見えた会話の数。
    """

    recipient_id: str
    day: str
    proposal_id: str
    talks: int
    pushed_at: str
    push_tokens: tuple[str, ...] = ()


@dataclass(frozen=True)
class Reminder:
    """取りこぼしを防ぐお知らせ1件（人と種類ごと。設計判断 244）。

    DB 関数 claim_reminders の1行。refs は送った記録の鍵（expiring は提案の ID）。
    """

    kind: str  # expiring・signup・inactive
    recipient_id: str
    email: str
    recipient_name: str
    refs: tuple[str, ...]
    step: str | None  # signup の残っている手続き（questionnaire・agent・age）
    due_at: str | None  # 返事のいちばん早い期限・毎晩のAIマッチングが休みになる時刻
    notified_at: str
    email_enabled: bool = True
    push_tokens: tuple[str, ...] = ()


@dataclass(frozen=True)
class OpsAlert:
    """運営への通知1件（DB 関数 claim_ops_alerts の1行）。

    kind が report_spike のときは、item_count が直近 window_hours 時間の通報の数で、
    threshold がその基準の件数。review_backlog のときは、item_count が threshold 時間以上
    待っている審査の数（年齢確認 age_count・写真 photo_count）。
    """

    kind: str
    item_count: int
    age_count: int
    photo_count: int
    oldest_at: str | None
    threshold: int
    window_hours: int
    notified_at: str


_PAGE = 1000  # Data API が1回に返す行数の上限（supabase/config.toml の max_rows）


def _chunks(values: Sequence[str], size: int = 100) -> Iterator[Sequence[str]]:
    for start in range(0, len(values), size):
        yield values[start : start + size]


class Repository(Protocol):
    def get_profile(self, user_id: str) -> ProfileFacts | None: ...

    def get_answers(self, user_id: str) -> dict[str, Any]: ...

    def get_voice_requests(self, user_id: str) -> list[str]: ...

    def get_active_persona(self, user_id: str) -> dict[str, Any] | None: ...

    def create_persona_version(
        self, user_id: str, persona: GeneratedPersona, generator_name: str, generator_version: str
    ) -> dict[str, Any]: ...

    def get_plan_limits(self, plan: str) -> dict[str, Any] | None: ...

    def get_setting(self, key: str) -> Any: ...

    def count_matching_targets(self) -> int: ...

    # ---- 日次バッチ（設計書「マッチング処理フロー」）

    def expire_proposals(self) -> int: ...

    def purge_stale_locations(self) -> int: ...

    def list_matching_candidates(self) -> list[dict[str, Any]]: ...

    # 事前登録の間の挙動テスト（設計判断 141）
    def list_test_matching_candidates(self) -> list[dict[str, Any]]: ...

    def list_test_agent_pending_proposals(self) -> list[dict[str, Any]]: ...

    def respond_to_proposal(
        self, proposal_id: str, user_id: str, accept: bool, likeness_rating: int
    ) -> dict[str, Any] | None: ...

    def list_excluded_pairs(self) -> list[tuple[str, str]]: ...

    def list_session_load(self, run_date: date) -> list[dict[str, Any]]: ...

    def list_ai_bonus_users(self, now: datetime) -> set[str]: ...

    def list_stale_personas(self, limit: int) -> list[str]: ...

    def create_agent_sessions(self, rows: list[dict[str, Any]]) -> int: ...

    # さがす（設計判断 122）
    def list_queued_picks(self) -> list[dict[str, Any]]: ...

    def schedule_picks(self, rows: list[dict[str, Any]]) -> int: ...

    def skip_picks(self, pick_ids: Sequence[str]) -> int: ...

    def prune_picks(self) -> int: ...

    def save_discover_lists(self, run_date: date, lists: Mapping[str, Sequence[str]]) -> int: ...

    def list_queued_sessions(self, limit: int = 5000) -> list[dict[str, Any]]: ...

    def delete_queued_sessions(self, session_ids: Sequence[str]) -> None: ...

    def reset_stale_sessions(self, started_before: datetime, max_attempts: int) -> int: ...

    # AI どうしの数晩の会話（設計判断 197）
    def list_talks_to_continue(self, run_date: date, limit: int = 5000) -> list[dict[str, Any]]: ...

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
    ) -> bool: ...

    def claim_talk_night(
        self, session_id: str, attempt: int, run_date: date, engine_name: str, engine_version: str
    ) -> bool: ...

    def list_talk_messages(self, session_id: str) -> list[dict[str, Any]]: ...

    def save_talk_day(
        self,
        session_id: str,
        day: int,
        messages: list[dict[str, Any]],
        token_usage: dict[str, Any],
        ttl_hours: int,
        flags: list[dict[str, Any]],
        judgments: list[dict[str, Any]] | None,
    ) -> dict[str, Any]: ...

    def withhold_talk_day(
        self,
        session_id: str,
        day: int,
        messages: list[dict[str, Any]],
        token_usage: dict[str, Any],
        flags: list[dict[str, Any]],
    ) -> dict[str, Any]: ...

    def release_talk(
        self,
        session_id: str,
        error: str,
        token_usage: dict[str, Any] | None = None,
        give_up: bool = False,
        attempt: int | None = None,
    ) -> str: ...

    def end_talk(self, session_id: str, reason: str) -> bool: ...

    def tokens_used_on(self, run_date: date) -> int: ...

    def delete_push_tokens(self, tokens: Sequence[str]) -> int: ...

    # 運営のモニタリング（monitoring.py）が読むもの
    def list_sessions_since(self, start: date, limit: int) -> list[dict[str, Any]]: ...

    def list_session_messages(self, session_ids: Sequence[str]) -> list[dict[str, Any]]: ...

    def list_personas_by_id(self, persona_ids: Sequence[str]) -> list[dict[str, Any]]: ...

    def list_session_judgments(self, session_ids: Sequence[str]) -> list[dict[str, Any]]: ...

    def list_session_proposals(self, session_ids: Sequence[str]) -> list[dict[str, Any]]: ...

    def list_free_text_answers(
        self, user_ids: Sequence[str], question_ids: Sequence[str]
    ) -> list[dict[str, Any]]: ...


class SupabaseRepository:
    def __init__(self, url: str, secret_key: str, timeout: float = 20.0) -> None:
        if not secret_key:
            raise RepositoryError("SUPABASE_SECRET_KEY が設定されていません")
        self._client = httpx.Client(
            base_url=f"{url.rstrip('/')}/rest/v1",
            headers={"apikey": secret_key, "Content-Type": "application/json"},
            timeout=timeout,
        )

    def close(self) -> None:
        self._client.close()

    # ------------------------------------------------------------------ 低レベル

    def _get(self, path: str, params: dict[str, str]) -> list[dict[str, Any]]:
        response = self._client.get(path, params=params)
        if response.status_code >= 400:
            raise RepositoryError(
                f"GET {path} failed: {response.status_code} {response.text[:300]}"
            )
        return response.json()

    def _get_all(
        self, path: str, params: dict[str, str], limit: int | None = None
    ) -> list[dict[str, Any]]:
        """ページに分けて読む（Data API は1回に最大1000行まで返す）。params には order を入れる。"""
        rows: list[dict[str, Any]] = []
        while limit is None or len(rows) < limit:
            size = _PAGE if limit is None else min(_PAGE, limit - len(rows))
            page = self._get(path, {**params, "limit": str(size), "offset": str(len(rows))})
            rows += page
            if len(page) < size:
                break
        return rows

    def _get_in(
        self, path: str, column: str, values: Sequence[str], params: dict[str, str]
    ) -> list[dict[str, Any]]:
        """column が values のどれかの行（URL が長くなりすぎないよう、50件ずつ読む）。"""
        rows: list[dict[str, Any]] = []
        for chunk in _chunks(sorted(set(values)), 50):
            rows += self._get_all(path, {**params, column: f"in.({','.join(chunk)})"})
        return rows

    def _rpc(self, fn: str, args: dict[str, Any]) -> Any:
        response = self._client.post(f"/rpc/{fn}", json=args)
        if response.status_code >= 400:
            raise RepositoryError(f"RPC {fn} failed: {response.status_code} {response.text[:300]}")
        return response.json() if response.content else None

    def _rpc_all(self, fn: str, args: dict[str, Any], order: str) -> list[dict[str, Any]]:
        """行を返す DB 関数を、ページに分けて全部読む。

        Data API は、DB 関数の結果も1回に最大1000行（max_rows）で打ち切り、知らせない。
        order には行が一意に並ぶ列を入れる（ページの間で行が抜けたり重なったりしないように）。
        """
        rows: list[dict[str, Any]] = []
        while True:
            response = self._client.post(
                f"/rpc/{fn}",
                params={"order": order, "limit": str(_PAGE), "offset": str(len(rows))},
                json=args,
            )
            if response.status_code >= 400:
                raise RepositoryError(
                    f"RPC {fn} failed: {response.status_code} {response.text[:300]}"
                )
            page = response.json() if response.content else []
            rows += page or []
            if len(page or []) < _PAGE:
                return rows

    def _patch(
        self, path: str, params: dict[str, str], body: dict[str, Any]
    ) -> list[dict[str, Any]]:
        response = self._client.patch(
            path, params=params, json=body, headers={"Prefer": "return=representation"}
        )
        if response.status_code >= 400:
            raise RepositoryError(
                f"PATCH {path} failed: {response.status_code} {response.text[:300]}"
            )
        return response.json()

    def _delete(self, path: str, params: dict[str, str]) -> None:
        response = self._client.delete(path, params=params)
        if response.status_code >= 400:
            raise RepositoryError(
                f"DELETE {path} failed: {response.status_code} {response.text[:300]}"
            )

    # ------------------------------------------------------------------ 読み書き

    def get_profile(self, user_id: str) -> ProfileFacts | None:
        rows = self._get(
            "/profiles",
            {
                "select": "user_id,display_name,gender,seeking_gender,birth_date,prefecture",
                "user_id": f"eq.{user_id}",
                "limit": "1",
            },
        )
        if not rows:
            return None
        row = rows[0]
        return ProfileFacts(
            user_id=row["user_id"],
            display_name=row.get("display_name") or "",
            gender=row.get("gender"),
            seeking_gender=row.get("seeking_gender"),
            birth_date=row.get("birth_date"),
            prefecture=row.get("prefecture"),
        )

    def get_answers(self, user_id: str) -> dict[str, Any]:
        rows = self._get(
            "/questionnaire_answers",
            {"select": "question_id,answer", "user_id": f"eq.{user_id}"},
        )
        return {row["question_id"]: row["answer"] for row in rows}

    def get_voice_requests(self, user_id: str) -> list[str]:
        """「私らしくない」から本人が残した希望（新しい順に5つまで。設計判断 251）。"""
        rows = self._get(
            "/voice_requests",
            {
                "select": "request",
                "user_id": f"eq.{user_id}",
                "order": "created_at.desc",
                "limit": "5",
            },
        )
        return [row["request"] for row in rows]

    def get_active_persona(self, user_id: str) -> dict[str, Any] | None:
        rows = self._get(
            "/agent_personas",
            {"select": "*", "user_id": f"eq.{user_id}", "is_active": "eq.true", "limit": "1"},
        )
        return rows[0] if rows else None

    def create_persona_version(
        self, user_id: str, persona: GeneratedPersona, generator_name: str, generator_version: str
    ) -> dict[str, Any]:
        return self._rpc(
            "create_persona_version",
            {
                "p_user_id": user_id,
                "p_persona_text": persona.persona_text,
                "p_hard_constraints": persona.hard_constraints,
                "p_style": persona.style,
                "p_generator_name": generator_name,
                "p_generator_version": generator_version,
            },
        )

    def get_plan_limits(self, plan: str) -> dict[str, Any] | None:
        rows = self._get("/plan_limits", {"select": "*", "plan": f"eq.{plan}", "limit": "1"})
        return rows[0] if rows else None

    def get_setting(self, key: str) -> Any:
        rows = self._get("/service_settings", {"select": "value", "key": f"eq.{key}", "limit": "1"})
        return rows[0]["value"] if rows else None

    def count_matching_targets(self) -> int:
        """日次バッチの対象者（提供エリア内で、年齢確認済みの利用中の利用者）の数。"""
        areas = self.get_setting("service_area_prefectures") or []
        if not areas:
            return 0
        response = self._client.get(
            "/profiles",
            params={
                "select": "user_id",
                "status": "eq.active",
                "age_verified_at": "not.is.null",
                "prefecture": f"in.({','.join(areas)})",
            },
            headers={"Prefer": "count=exact", "Range": "0-0"},
        )
        if response.status_code >= 400:
            raise RepositoryError(f"count failed: {response.status_code} {response.text[:300]}")
        content_range = response.headers.get("content-range", "*/0")
        return int(content_range.split("/")[-1] or 0)

    # ------------------------------------------------------------------ 日次バッチ

    def expire_proposals(self) -> int:
        return int(self._rpc("expire_proposals", {}) or 0)

    def purge_stale_locations(self) -> int:
        """最後の更新から90日たった位置情報を消す（設計判断 118）。消した件数を返す。"""
        return int(self._rpc("purge_stale_locations", {}) or 0)

    def list_matching_candidates(self) -> list[dict[str, Any]]:
        return self._rpc_all("list_matching_candidates", {}, "user_id.asc")

    def list_test_matching_candidates(self) -> list[dict[str, Any]]:
        """事前登録の間の挙動テストの候補（架空の利用者とテスト用アカウントだけ。設計判断 141）。"""
        return self._rpc_all("list_test_matching_candidates", {}, "user_id.asc")

    def list_test_agent_pending_proposals(self) -> list[dict[str, Any]]:
        """架空の利用者に届いた、返事待ちの AIマッチング（設計判断 141）。"""
        return self._rpc_all("list_test_agent_pending_proposals", {}, "proposal_id.asc")

    def respond_to_proposal(
        self, proposal_id: str, user_id: str, accept: bool, likeness_rating: int
    ) -> dict[str, Any] | None:
        """AIマッチングに返事をする（利用者の返事と同じ DB 関数）。

        双方が「いいね」なら本マッチングを作る。
        """
        rows = self._rpc(
            "respond_to_proposal",
            {
                "p_proposal_id": proposal_id,
                "p_user_id": user_id,
                "p_accept": accept,
                "p_likeness_rating": likeness_rating,
            },
        )
        return rows[0] if rows else None

    def list_excluded_pairs(self) -> list[tuple[str, str]]:
        """ブロックした組と、これまでに会話した組（会話が増えるほど行が増えるので、全ページ読む）。"""
        rows = self._rpc_all("list_excluded_pairs", {}, "user_x.asc,user_y.asc")
        return [(row["user_x"], row["user_y"]) for row in rows]

    def list_session_load(self, run_date: date) -> list[dict[str, Any]]:
        """その日に始めた会話と、まだ始めていない会話（1人あたりの、1晩に始める会話の数を数えるため）。

        数晩の会話の続きの晩（1晩目を前の日に話した会話）は数えない（設計判断 197）。
        """
        day = run_date.isoformat()
        return self._get_all(
            "/agent_sessions",
            {
                "select": "id,user_a,user_b",
                "or": (
                    f"(status.eq.queued,and(run_date.eq.{day},"
                    f"or(talk_started_on.is.null,talk_started_on.eq.{day})))"
                ),
                "order": "id.asc",
            },
        )

    def list_stale_personas(self, limit: int) -> list[str]:
        """質問票を直したあと、あなたのAI（ペルソナ）がまだ作り直されていない利用中の人（古い順）。"""
        rows = self._rpc("list_stale_personas", {"p_limit": limit}) or []
        return [row["user_id"] for row in rows]

    def list_ai_bonus_users(self, now: datetime) -> set[str]:
        """友だち紹介の特典（女性）で、今夜のAIの会話が2倍になる人（設計判断 164）。"""
        rows = self._get_all(
            "/referral_rewards",
            {
                "select": "id,user_id",
                "kind": "eq.ai_bonus",
                "status": "eq.applied",
                "ai_bonus_until": f"gt.{now.isoformat()}",
                "order": "id.asc",
            },
        )
        return {row["user_id"] for row in rows}

    def create_agent_sessions(self, rows: list[dict[str, Any]]) -> int:
        if not rows:
            return 0
        return int(self._rpc("create_agent_sessions", {"p_rows": rows}) or 0)

    # ------------------------------------------------------------------ さがす（設計判断 122）

    def list_queued_picks(self) -> list[dict[str, Any]]:
        """会話を待っている選んだ記録（古い順）。

        選ばれた人がさがすに出ているか（target_discoverable）も返す。
        """
        return self._rpc_all("list_queued_picks", {}, "created_at.asc,id.asc")

    def schedule_picks(self, rows: list[dict[str, Any]]) -> int:
        """選んだお相手との会話を作り、選んだ記録に結び付ける（100組ずつ）。作った会話の数を返す。"""
        created = 0
        for start in range(0, len(rows), 100):
            created += int(self._rpc("schedule_picks", {"p_rows": rows[start : start + 100]}) or 0)
        return created

    def skip_picks(self, pick_ids: Sequence[str]) -> int:
        """会話を作れない選んだ記録を閉じる（500件ずつ）。閉じた数を返す。"""
        skipped = 0
        for chunk in _chunks(list(pick_ids), 500):
            skipped += int(self._rpc("skip_picks", {"p_ids": list(chunk)}) or 0)
        return skipped

    def prune_picks(self) -> int:
        """済んでから30日たった選んだ記録を消す。消した数を返す。"""
        return int(self._rpc("prune_picks", {}) or 0)

    def save_discover_lists(self, run_date: date, lists: Mapping[str, Sequence[str]]) -> int:
        """一覧の候補を保存し（100人ずつ）、今夜作り直さなかった人の分を消す。保存した人数を返す。

        1人の候補は最大で batch_discover_size 人（既定100）なので、1回に送るのは数百キロバイトまで。
        """
        rows = [{"user_id": user_id, "candidate_ids": list(ids)} for user_id, ids in lists.items()]
        saved = 0
        for start in range(0, len(rows), 100):
            saved += int(
                self._rpc(
                    "save_discover_lists",
                    {"p_run_date": run_date.isoformat(), "p_rows": rows[start : start + 100]},
                )
                or 0
            )
        self._rpc("prune_discover_lists", {"p_run_date": run_date.isoformat()})
        return saved

    def list_queued_sessions(self, limit: int = 5000) -> list[dict[str, Any]]:
        """未実行の会話（古い順に limit 件まで。1000件を超えてもページに分けて読む）。"""
        return self._get_all(
            "/agent_sessions",
            {
                "select": "id,user_a,user_b,attempt,run_date,created_at",
                "status": "eq.queued",
                "order": "created_at.asc,id.asc",
            },
            limit=limit,
        )

    def delete_queued_sessions(self, session_ids: Sequence[str]) -> None:
        for chunk in _chunks(list(session_ids)):
            self._delete(
                "/agent_sessions", {"id": f"in.({','.join(chunk)})", "status": "eq.queued"}
            )

    def reset_stale_sessions(self, started_before: datetime, max_attempts: int) -> int:
        """前回のバッチが途中で止まり running のまま残った会話を戻す（戻した数を返す）。

        まだ何も残していない会話は queued か failed、数晩の会話の途中は talking に戻すか、
        見えている所までで終える（DB 関数 reset_stale_sessions。設計判断 197）。
        """
        return int(
            self._rpc(
                "reset_stale_sessions",
                {"p_started_before": started_before.isoformat(), "p_max_attempts": max_attempts},
            )
            or 0
        )

    # ------------------------------------------------------------------ 数晩の会話（設計判断 197）

    def list_talks_to_continue(self, run_date: date, limit: int = 5000) -> list[dict[str, Any]]:
        """今夜、続きを話す会話（前の晩までに発言を残した途中の会話。古い順に limit 件まで）。

        a・b は話す人の情報（日次バッチの候補と同じ形）。いま話を続けられない人は None。
        """
        return self._rpc_all(
            "list_talks_to_continue",
            {"p_run_date": run_date.isoformat(), "p_limit": limit},
            "last_talk_on.asc,session_id.asc",
        )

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
        """queued の会話を running にし、1晩目を始める（何晩・1晩に何発言話すかを決める）。

        ほかの実行が先に取っていたら False。
        """
        rows = self._patch(
            "/agent_sessions",
            {"id": f"eq.{session_id}", "status": "eq.queued"},
            {
                "status": "running",
                "attempt": attempt,
                "run_date": run_date.isoformat(),
                "persona_a_id": persona_a_id,
                "persona_b_id": persona_b_id,
                "engine_name": engine_name,
                "engine_version": engine_version,
                "talk_days": talk_days,
                "turns_per_day": turns_per_day,
                "started_at": datetime.now().astimezone().isoformat(),
                "finished_at": None,
                "error": None,
            },
        )
        return bool(rows)

    def claim_talk_night(
        self, session_id: str, attempt: int, run_date: date, engine_name: str, engine_version: str
    ) -> bool:
        """途中の会話（talking）を running にし、今夜の続きを話す。

        今夜もう話した・ほかの実行が先に取っていた・会話が止まっていたら False。
        """
        rows = self._patch(
            "/agent_sessions",
            {
                "id": f"eq.{session_id}",
                "status": "eq.talking",
                "last_talk_on": f"lt.{run_date.isoformat()}",
            },
            {
                "status": "running",
                "attempt": attempt,
                "run_date": run_date.isoformat(),
                "engine_name": engine_name,
                "engine_version": engine_version,
                "started_at": datetime.now().astimezone().isoformat(),
                "error": None,
            },
        )
        return bool(rows)

    def list_talk_messages(self, session_id: str) -> list[dict[str, Any]]:
        """前の晩までの発言（発言の順。見せる時刻も）。"""
        return self._get_all(
            "/agent_messages",
            {
                "select": "turn,speaker,content,visible_at",
                "session_id": f"eq.{session_id}",
                "order": "turn.asc",
            },
        )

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
        """その晩の発言を、見せる時刻とともに残す
        （1晩目は AIマッチングを作り、最後の晩は AIの感想も残す）。

        {"saved": 残したか, "status": 会話の状態} を返す。会話がもう止まっていたら saved は False。
        """
        return dict(
            self._rpc(
                "save_talk_day",
                {
                    "p_session_id": session_id,
                    "p_day": day,
                    "p_messages": messages,
                    "p_token_usage": token_usage,
                    "p_ttl_hours": ttl_hours,
                    "p_flags": flags,
                    "p_judgments": judgments,
                },
            )
            or {}
        )

    def withhold_talk_day(
        self,
        session_id: str,
        day: int,
        messages: list[dict[str, Any]],
        token_usage: dict[str, Any],
        flags: list[dict[str, Any]],
    ) -> dict[str, Any]:
        """不適切な内容が見つかった晩の発言を、本人に見せずに残し、会話を終える
        （設計判断 101・197）。

        {"withheld": 残したか, "status": 会話の状態} を返す。
        会話がもう止まっていたら withheld は False。
        """
        return dict(
            self._rpc(
                "withhold_talk_day",
                {
                    "p_session_id": session_id,
                    "p_day": day,
                    "p_messages": messages,
                    "p_token_usage": token_usage,
                    "p_flags": flags,
                },
            )
            or {}
        )

    def release_talk(
        self,
        session_id: str,
        error: str,
        token_usage: dict[str, Any] | None = None,
        give_up: bool = False,
        attempt: int | None = None,
    ) -> str:
        """その晩の発言を作れなかった会話を、やり直すか（queued・talking）、あきらめる。

        attempt を渡すと、試した回数をその値に戻す（Claude API が使えなかったときは数えない）。
        戻した後の会話の状態を返す。
        """
        return str(
            self._rpc(
                "release_talk",
                {
                    "p_session_id": session_id,
                    "p_error": error[:500],
                    "p_token_usage": token_usage or {},
                    "p_give_up": give_up,
                    "p_attempt": attempt,
                },
            )
            or ""
        )

    def end_talk(self, session_id: str, reason: str) -> bool:
        """続きを話せなくなった会話を、見えている所までで終える（unavailable・failed）。"""
        return bool(self._rpc("end_talk", {"p_session_id": session_id, "p_reason": reason}))

    def tokens_used_on(self, run_date: date) -> int:
        return int(self._rpc("tokens_used_on", {"p_run_date": run_date.isoformat()}) or 0)

    def delete_push_tokens(self, tokens: Sequence[str]) -> int:
        """届かなくなったプッシュ通知の宛先を消す。"""
        if not tokens:
            return 0
        return int(self._rpc("delete_push_tokens", {"p_tokens": sorted(set(tokens))}) or 0)

    # ------------------------------------------------------- Google Play の課金（設計判断 106）

    def record_google_play_purchase(
        self, purchase_token: str, purchase: dict[str, Any]
    ) -> GooglePlayRecord:
        """Google Play の購入の状態を書く（本人は購入に付けた ID などから DB 関数が探す）。"""
        rows = self._rpc(
            "record_google_play_purchase",
            {"p_purchase_token": purchase_token, "p_purchase": purchase},
        )
        row = rows[0] if isinstance(rows, list) and rows else {}
        return GooglePlayRecord(
            outcome=str(row.get("outcome") or "unknown_user"),
            should_acknowledge=bool(row.get("should_acknowledge")),
            status=row.get("status"),
        )

    def mark_google_play_acknowledged(self, purchase_token: str) -> None:
        self._patch(
            "/google_play_purchases",
            {"purchase_token": f"eq.{purchase_token}"},
            {"acknowledged": True},
        )

    def google_play_tokens_to_recheck(
        self, now: datetime, within: timedelta, limit: int
    ) -> list[str]:
        """期限が近い・過ぎた Google Play の有料会員と、承認がまだの購入（3日以内）。"""
        expiring = self._get_all(
            "/subscriptions",
            {
                "select": "subscription_id",
                "provider": "eq.google_play",
                "status": "in.(active,trialing,past_due)",
                "current_period_end": f"lt.{(now + within).isoformat()}",
                "order": "user_id",
            },
            limit=limit,
        )
        unacknowledged = self._get_all(
            "/google_play_purchases",
            {
                "select": "purchase_token",
                "acknowledged": "is.false",
                "created_at": f"gt.{(now - timedelta(days=3)).isoformat()}",
                "order": "purchase_token",
            },
            limit=limit,
        )
        tokens = [str(r["subscription_id"]) for r in expiring if r.get("subscription_id")]
        tokens += [str(r["purchase_token"]) for r in unacknowledged]
        return list(dict.fromkeys(tokens))

    def google_play_free_month_rewards(self) -> list[GooglePlayReward]:
        """Google Play で有料会員中（自動更新あり）の人の、まだ使っていない1か月無料。"""
        subscribers = self._get_all(
            "/subscriptions",
            {
                "select": "user_id,subscription_id",
                "provider": "eq.google_play",
                "status": "eq.active",
                "cancel_at_period_end": "is.false",
                "order": "user_id",
            },
        )
        tokens = {
            str(r["user_id"]): str(r["subscription_id"])
            for r in subscribers
            if r.get("subscription_id")
        }
        if not tokens:
            return []
        rewards = self._get_in(
            "/referral_rewards",
            "user_id",
            list(tokens),
            {
                "select": "id,user_id",
                "kind": "eq.free_month",
                "status": "eq.pending",
                "order": "id",
            },
        )
        return [
            GooglePlayReward(str(r["id"]), str(r["user_id"]), tokens[str(r["user_id"])])
            for r in rewards
            if str(r["user_id"]) in tokens
        ]

    def mark_google_play_reward_applied(self, reward_id: str, reference: str) -> bool:
        rows = self._patch(
            "/referral_rewards",
            {"id": f"eq.{reward_id}", "status": "eq.pending"},
            {
                "status": "applied",
                "applied_at": datetime.now(UTC).isoformat(),
                "store_reference": reference,
            },
        )
        return bool(rows)

    # ------------------------------------------------------------------ メッセージの通知

    def claim_message_notifications(
        self, delay_minutes: int, limit: int, include_push: bool = False
    ) -> list[MessageNotification]:
        """未読のメッセージを知らせる相手を取り出す（知らせた時刻は DB 関数が記録する）。

        include_push のときは、メールを止めていてもプッシュ通知の宛先がある人を含め、宛先も受け取る
        （プッシュ通知を使わないときは前の版と同じ呼び方にする。設計判断 102）
        """
        args: dict[str, Any] = {"p_delay": f"{delay_minutes} minutes", "p_limit": limit}
        if include_push:
            args["p_include_push"] = True
        rows = self._rpc("claim_message_notifications", args) or []
        return [
            MessageNotification(
                match_id=row["match_id"],
                recipient_id=row["recipient_id"],
                email=row["email"],
                recipient_name=row.get("recipient_name") or "",
                counterpart_name=row.get("counterpart_name") or "",
                unread_count=int(row.get("unread_count") or 0),
                notified_at=row["notified_at"],
                email_enabled=row.get("email_enabled", True) is not False,
                push_tokens=tuple(row.get("push_tokens") or ()),
            )
            for row in rows
        ]

    def release_message_notification(self, item: MessageNotification) -> None:
        """送れなかった通知の記録を戻す（次の回にもう一度送る）。"""
        self._rpc(
            "release_message_notification",
            {
                "p_match_id": item.match_id,
                "p_recipient_id": item.recipient_id,
                "p_notified_at": item.notified_at,
            },
        )

    # ------------------------------------------- AI どうしの会話の知らせ（設計判断 197）

    def claim_talk_notifications(
        self, limit: int, include_push: bool = False
    ) -> list[TalkNotification]:
        """AIマッチングの始まりと会話の終わりを知らせる相手を取り出す
        （知らせた時刻は DB 関数が記録する）。

        include_push のときは、メールを止めていてもプッシュ通知の宛先がある人を含め、
        宛先も受け取る。
        """
        rows = (
            self._rpc(
                "claim_talk_notifications", {"p_limit": limit, "p_include_push": include_push}
            )
            or []
        )
        return [
            TalkNotification(
                kind=row["kind"],
                proposal_id=row["proposal_id"],
                recipient_id=row["recipient_id"],
                email=row.get("email") or "",
                recipient_name=row.get("recipient_name") or "",
                likes_from=row.get("likes_from"),
                expires_at=row.get("expires_at"),
                notified_at=row["notified_at"],
                email_enabled=row.get("email_enabled") is True,
                push_tokens=tuple(row.get("push_tokens") or ()),
            )
            for row in rows
        ]

    def release_talk_notification(self, item: TalkNotification) -> None:
        """届けられなかった知らせの記録を戻す（次の回にもう一度知らせる）。"""
        self._rpc(
            "release_talk_notification",
            {
                "p_proposal_id": item.proposal_id,
                "p_kind": item.kind,
                "p_notified_at": item.notified_at,
            },
        )

    def claim_talk_progress_pushes(self, limit: int) -> list[TalkProgressPush]:
        """会話の途中をプッシュ通知で知らせる相手を取り出す（送った日は DB 関数が記録する）。"""
        rows = self._rpc("claim_talk_progress_pushes", {"p_limit": limit}) or []
        return [
            TalkProgressPush(
                recipient_id=row["recipient_id"],
                day=row["day"],
                proposal_id=row["proposal_id"],
                talks=int(row.get("talks") or 1),
                pushed_at=row["pushed_at"],
                push_tokens=tuple(row.get("push_tokens") or ()),
            )
            for row in rows
        ]

    def release_talk_progress_push(self, item: TalkProgressPush) -> None:
        """届けられなかった途中のプッシュ通知の記録を戻す（次の回にもう一度送る）。"""
        self._rpc(
            "release_talk_progress_push",
            {"p_user_id": item.recipient_id, "p_day": item.day, "p_pushed_at": item.pushed_at},
        )

    # ------------------------------------------- 取りこぼしを防ぐお知らせ（設計判断 244）

    def claim_reminders(self, limit: int, include_push: bool = False) -> list[Reminder]:
        """返事の期限の前・登録の途中・しばらく開いていない人を取り出す
        （送った記録は DB 関数が残す）。"""
        rows = (
            self._rpc("claim_reminders", {"p_limit": limit, "p_include_push": include_push}) or []
        )
        return [
            Reminder(
                kind=row["kind"],
                recipient_id=row["recipient_id"],
                email=row.get("email") or "",
                recipient_name=row.get("recipient_name") or "",
                refs=tuple(row.get("refs") or ()),
                step=row.get("step"),
                due_at=row.get("due_at"),
                notified_at=row["notified_at"],
                email_enabled=row.get("email_enabled") is True,
                push_tokens=tuple(row.get("push_tokens") or ()),
            )
            for row in rows
        ]

    def release_reminder(self, item: Reminder) -> None:
        """届けられなかった知らせの記録を消す（次の回にもう一度知らせる）。"""
        self._rpc(
            "release_reminder",
            {
                "p_user_id": item.recipient_id,
                "p_kind": item.kind,
                "p_refs": list(item.refs),
                "p_notified_at": item.notified_at,
            },
        )

    # ------------------------------------------------- 更新の前のお知らせ（設計判断 133）

    def claim_renewal_reminders(self, within_days: int, limit: int) -> list[RenewalReminder]:
        """更新日まで within_days 日以内の、3・6・12か月のプランの有料会員を取り出す。

        送った更新日は DB 関数が記録する（同じ更新日に二度送らない）。
        """
        rows = (
            self._rpc("claim_renewal_reminders", {"p_within_days": within_days, "p_limit": limit})
            or []
        )
        return [
            RenewalReminder(
                user_id=row["user_id"],
                email=row["email"],
                plan_months=int(row["plan_months"]),
                current_period_end=row["current_period_end"],
                provider=row.get("provider") or "stripe",
            )
            for row in rows
        ]

    def release_renewal_reminder(self, item: RenewalReminder) -> None:
        """送れなかったお知らせの記録を戻す（次の回にもう一度送る）。"""
        self._rpc(
            "release_renewal_reminder",
            {"p_user_id": item.user_id, "p_period_end": item.current_period_end},
        )

    # ------------------------------------------------------------------ 運営への通知（設計判断 66）

    def claim_ops_alerts(self) -> list[OpsAlert]:
        """送るべき運営への通知を取り出す。

        同じ通知を1日に何度も送らないよう、送った時刻は DB 関数が記録する。
        """
        rows = self._rpc("claim_ops_alerts", {}) or []
        return [
            OpsAlert(
                kind=row["kind"],
                item_count=int(row.get("item_count") or 0),
                age_count=int(row.get("age_count") or 0),
                photo_count=int(row.get("photo_count") or 0),
                oldest_at=row.get("oldest_at"),
                threshold=int(row.get("threshold") or 0),
                window_hours=int(row.get("window_hours") or 0),
                notified_at=row["notified_at"],
            )
            for row in rows
        ]

    def release_ops_alert(self, alert: OpsAlert) -> None:
        """送れなかった運営への通知の記録を戻す（次の回にもう一度送る）。"""
        self._rpc("release_ops_alert", {"p_kind": alert.kind, "p_notified_at": alert.notified_at})

    def record_daily_counts(self) -> None:
        """今日の有料会員と利用中の人の数を残す（同じ日は上書き。設計判断 91）。"""
        self._rpc("record_daily_counts", {})

    def prune_account_signals(self) -> int:
        """端末と通信元の、180日使われていない記録を消す（設計判断 100）。消した数を返す。"""
        return int(self._rpc("prune_account_signals", {}) or 0)

    # ------------------------------------------------------------------ 運営のモニタリング

    def list_sessions_since(self, start: date, limit: int) -> list[dict[str, Any]]:
        """start 以降の日次バッチの会話（新しい順に limit 件まで）。"""
        return self._get_all(
            "/agent_sessions",
            {
                "select": "id,user_a,user_b,persona_a_id,persona_b_id,status,error,run_date",
                "run_date": f"gte.{start.isoformat()}",
                "order": "run_date.desc,created_at.desc,id.asc",
            },
            limit=limit,
        )

    def list_session_messages(self, session_ids: Sequence[str]) -> list[dict[str, Any]]:
        return self._get_in(
            "/agent_messages",
            "session_id",
            session_ids,
            {"select": "session_id,turn,speaker,content", "order": "session_id.asc,turn.asc"},
        )

    def list_personas_by_id(self, persona_ids: Sequence[str]) -> list[dict[str, Any]]:
        return self._get_in(
            "/agent_personas",
            "id",
            persona_ids,
            {"select": "id,user_id,style,persona_text,generator_name", "order": "id.asc"},
        )

    def list_session_judgments(self, session_ids: Sequence[str]) -> list[dict[str, Any]]:
        return self._get_in(
            "/agent_judgments",
            "session_id",
            session_ids,
            {"select": "session_id,side,decision,score", "order": "session_id.asc,side.asc"},
        )

    def list_session_proposals(self, session_ids: Sequence[str]) -> list[dict[str, Any]]:
        return self._get_in(
            "/proposals",
            "session_id",
            session_ids,
            {
                "select": "session_id,user_id,status,likeness_rating",
                "order": "session_id.asc,user_id.asc",
            },
        )

    def list_free_text_answers(
        self, user_ids: Sequence[str], question_ids: Sequence[str]
    ) -> list[dict[str, Any]]:
        return self._get_in(
            "/questionnaire_answers",
            "user_id",
            user_ids,
            {
                "select": "user_id,question_id,answer",
                "question_id": f"in.({','.join(question_ids)})",
                "order": "user_id.asc,question_id.asc",
            },
        )
