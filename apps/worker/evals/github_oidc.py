"""GitHub Actions から Claude を呼ぶための認証（Workload Identity Federation）。

API キーを置かずに、GitHub Actions の OIDC トークンを Claude のアクセストークンに交換する。
GitHub のトークンは約5分で切れ、使い回せないことがあるため、交換のたびに取り直す。

ジョブに必要なもの：
  permissions: id-token: write
    （ACTIONS_ID_TOKEN_REQUEST_URL と ACTIONS_ID_TOKEN_REQUEST_TOKEN が入る）
  環境変数（.github/workflows/anthropic-wif-test.yml に書いてある。鍵ではない）
    ANTHROPIC_FEDERATION_RULE_ID   フェデレーションのルール（fdrl_...）
    ANTHROPIC_ORGANIZATION_ID      組織の ID（UUID）
    ANTHROPIC_SERVICE_ACCOUNT_ID   サービスアカウント（svac_...、任意）
    ANTHROPIC_WORKSPACE_ID         ワークスペース（wrkspc_...）
                                   ルールが複数のワークスペースを持つときは必須
"""

from __future__ import annotations

import base64
import json
import os
from urllib.parse import quote

import anthropic
import httpx
from anthropic import WorkloadIdentityCredentials

# Claude のトークン交換が受け付ける audience
# （Anthropic のドキュメントにある GitHub Actions の手順と同じ値）
AUDIENCE = "https://api.anthropic.com"

REQUIRED_ENV = ("ANTHROPIC_FEDERATION_RULE_ID", "ANTHROPIC_ORGANIZATION_ID")
OPTIONAL_ENV = ("ANTHROPIC_SERVICE_ACCOUNT_ID", "ANTHROPIC_WORKSPACE_ID")
GITHUB_ENV = ("ACTIONS_ID_TOKEN_REQUEST_URL", "ACTIONS_ID_TOKEN_REQUEST_TOKEN")

# 診断で表示する、GitHub の OIDC トークンの項目（ルールの条件と見比べるもの。鍵ではない）
DISPLAY_CLAIMS = (
    "iss",
    "aud",
    "sub",
    "repository",
    "repository_owner",
    "ref",
    "ref_type",
    "event_name",
    "environment",
    "workflow_ref",
    "job_workflow_ref",
    "runner_environment",
)


def federation_configured() -> bool:
    """GitHub Actions の中で、フェデレーションの設定がそろっているか。"""
    return all(os.environ.get(name) for name in (*REQUIRED_ENV, *GITHUB_ENV))


def missing_settings() -> list[str]:
    return [name for name in (*REQUIRED_ENV, *GITHUB_ENV) if not os.environ.get(name)]


def fetch_github_oidc_token() -> str:
    """GitHub Actions の OIDC トークンを、呼ばれるたびに新しく取る（値は表示しない）。"""
    url = os.environ["ACTIONS_ID_TOKEN_REQUEST_URL"]
    separator = "&" if "?" in url else "?"
    response = httpx.get(
        f"{url}{separator}audience={quote(AUDIENCE, safe='')}",
        headers={"Authorization": f"bearer {os.environ['ACTIONS_ID_TOKEN_REQUEST_TOKEN']}"},
        timeout=15,
    )
    response.raise_for_status()
    value = response.json().get("value")
    if not isinstance(value, str) or not value:
        raise RuntimeError("GitHub の OIDC トークンを取れませんでした（応答に value がない）")
    return value


def describe_identity_token(token: str) -> dict[str, object]:
    """トークンの中身のうち、ルールの条件と見比べる項目だけを返す。

    署名は確かめない（表示のためだけ）。トークンそのものや署名は返さない。
    """
    try:
        payload = token.split(".")[1]
        claims = json.loads(base64.urlsafe_b64decode(payload + "=" * (-len(payload) % 4)))
    except (IndexError, ValueError):
        return {"error": "トークンの形が正しくない"}
    if not isinstance(claims, dict):
        return {"error": "トークンの形が正しくない"}
    shown: dict[str, object] = {k: claims[k] for k in DISPLAY_CLAIMS if k in claims}
    if isinstance(claims.get("exp"), int) and isinstance(claims.get("iat"), int):
        shown["lifetime_s"] = claims["exp"] - claims["iat"]
    shown["has_jti"] = "jti" in claims
    return shown


def federated_client(**kwargs: object) -> anthropic.Anthropic:
    """フェデレーションで認証する Claude のクライアント（1つを使い回すと、交換の回数が減る）。"""
    if missing := missing_settings():
        raise RuntimeError(f"フェデレーションの設定が足りません：{', '.join(missing)}")
    if os.environ.get("ANTHROPIC_API_KEY") or os.environ.get("ANTHROPIC_AUTH_TOKEN"):
        # キーがあると、フェデレーションより優先されてしまう
        raise RuntimeError(
            "ANTHROPIC_API_KEY か ANTHROPIC_AUTH_TOKEN が設定されています。外してください"
        )
    credentials = WorkloadIdentityCredentials(
        identity_token_provider=fetch_github_oidc_token,
        federation_rule_id=os.environ["ANTHROPIC_FEDERATION_RULE_ID"],
        organization_id=os.environ["ANTHROPIC_ORGANIZATION_ID"],
        service_account_id=os.environ.get("ANTHROPIC_SERVICE_ACCOUNT_ID") or None,
        workspace_id=os.environ.get("ANTHROPIC_WORKSPACE_ID") or None,
    )
    return anthropic.Anthropic(credentials=credentials, **kwargs)  # type: ignore[arg-type]
