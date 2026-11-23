"""DB へのアクセス（Supabase の Data API を service role の secret キーで呼ぶ）。

secret キーは RLS を越えるため、このワーカーとNext.jsのサーバー側にだけ置く。
テストでは同じメソッドを持つ偽物（tests/fakes.py）に差し替える。
"""

from typing import Any, Protocol

import httpx

from sakini_worker.persona.base import GeneratedPersona, ProfileFacts


class RepositoryError(RuntimeError):
    pass


class Repository(Protocol):
    def get_profile(self, user_id: str) -> ProfileFacts | None: ...

    def get_answers(self, user_id: str) -> dict[str, Any]: ...

    def get_active_persona(self, user_id: str) -> dict[str, Any] | None: ...

    def create_persona_version(
        self, user_id: str, persona: GeneratedPersona, generator_name: str, generator_version: str
    ) -> dict[str, Any]: ...

    def get_plan_limits(self, plan: str) -> dict[str, Any] | None: ...

    def get_setting(self, key: str) -> Any: ...

    def count_matching_targets(self) -> int: ...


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

    def _rpc(self, fn: str, args: dict[str, Any]) -> Any:
        response = self._client.post(f"/rpc/{fn}", json=args)
        if response.status_code >= 400:
            raise RepositoryError(f"RPC {fn} failed: {response.status_code} {response.text[:300]}")
        return response.json()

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
