"""審査待ちの年齢確認を機械で確かめ、結果を DB に残す（設計判断 174）。

EventBridge Scheduler が決まった間隔で ECS のタスクとして起動する
（infra/terraform/app/age_check.tf）。

  python -m sakini_worker.age_check

β版の間は影の運用：結果を age_verification_checks に残して運営の画面に出すだけで、
承認・却下はしない。
確かめる順：書類を読む（Claude）→ 自撮りの顔を見る・書類の顔と比べる（Rekognition）
→ 手の形を見る（Claude）。
同じタスクで、機械の確認より先に、自撮りの顔の数値での二重登録の照らし合わせ（設計判断 189。
identity_faces.py）も動く。機械の確認と照らし合わせは、別々に動かしたり止めたりできる。
画像はメモリの中だけで扱い、ファイルにもログにも残さない。ログに出すのは申請の ID と結果の種類だけ。
"""

from __future__ import annotations

import json
import logging
import sys
from collections.abc import Callable
from dataclasses import asdict, dataclass
from datetime import date, datetime
from typing import Any, Protocol
from urllib.parse import quote
from zoneinfo import ZoneInfo

import httpx

from sakini_worker.age_check.collection import FaceHit
from sakini_worker.age_check.decision import CheckResult, decide, error_result, review_result
from sakini_worker.age_check.faces import FaceAnalyzer, FaceComparison, SelfieFaces
from sakini_worker.age_check.identity_faces import (
    FaceDeletion,
    FaceJob,
    FaceReport,
    run_face_matching,
)
from sakini_worker.age_check.images import ImageUnreadable, normalize_image
from sakini_worker.age_check.reader import PoseReading, Reader, ReaderRefused
from sakini_worker.config import Settings, get_settings

logger = logging.getLogger(__name__)

JST = ZoneInfo("Asia/Tokyo")
BUCKET = "id-documents"
# Claude（画像2枚の読み取り）と Rekognition の待ち時間（秒）と、やり直しの回数
READER_TIMEOUT = 60.0
FACES_TIMEOUT = 30.0
MAX_RETRIES = 2


class StoreError(RuntimeError):
    """DB・Storage の読み書きの失敗。メッセージに画像のパスや利用者の ID を入れない。"""


@dataclass(frozen=True)
class DueCheck:
    """確かめる申請（DB 関数 age_checks_due の1行）。"""

    verification_id: str
    document_type: str
    storage_path: str
    selfie_path: str | None
    selfie_pose: str | None
    declared_birth_date: date | None


class CheckStore(Protocol):
    def due(self, limit: int, max_attempts: int) -> list[DueCheck]: ...

    def download(self, path: str) -> bytes | None:
        """画像を取り出す。見つからなければ None。"""
        ...

    def record(
        self, verification_id: str, result: CheckResult, face_threshold: float, model: str
    ) -> bool:
        """結果を残す。審査が済んでいた・すでに結果があるときは False。"""
        ...


def _check_status(response: httpx.Response, what: str) -> None:
    if response.status_code >= 400:
        raise StoreError(f"{what} failed: HTTP {response.status_code}")


def _parse_date(value: Any) -> date | None:
    return date.fromisoformat(value) if isinstance(value, str) and value else None


class SupabaseCheckStore:
    """Data API（DB 関数）と Storage を、ワーカーの secret キーで読み書きする。"""

    def __init__(
        self,
        url: str,
        secret_key: str,
        timeout: float = 30.0,
        transport: httpx.BaseTransport | None = None,
    ) -> None:
        if not secret_key:
            raise StoreError("SUPABASE_SECRET_KEY is not set")
        self._client = httpx.Client(
            base_url=url.rstrip("/"),
            headers={"apikey": secret_key},
            timeout=timeout,
            transport=transport,
        )

    def close(self) -> None:
        self._client.close()

    def due(self, limit: int, max_attempts: int) -> list[DueCheck]:
        response = self._client.post(
            "/rest/v1/rpc/age_checks_due", json={"p_limit": limit, "p_max_attempts": max_attempts}
        )
        _check_status(response, "listing due checks")
        return [
            DueCheck(
                verification_id=row["verification_id"],
                document_type=row["document_type"],
                storage_path=row["storage_path"],
                selfie_path=row.get("selfie_path"),
                selfie_pose=row.get("selfie_pose"),
                declared_birth_date=_parse_date(row.get("declared_birth_date")),
            )
            for row in response.json()
        ]

    def download(self, path: str) -> bytes | None:
        response = self._client.get(f"/storage/v1/object/{BUCKET}/{quote(path, safe='/')}")
        # 見つからないとき、Storage は 400 か 404 で答える（本文は {"statusCode": "404", ...}）
        if response.status_code in (400, 404) and "not_found" in response.text.lower().replace(
            " ", "_"
        ):
            return None
        _check_status(response, "downloading an image")
        return response.content

    def record(
        self, verification_id: str, result: CheckResult, face_threshold: float, model: str
    ) -> bool:
        born = result.document_birth_date
        response = self._client.post(
            "/rest/v1/rpc/record_age_verification_check",
            json={
                "p_verification_id": verification_id,
                "p_outcome": result.outcome,
                "p_reasons": result.reasons,
                "p_document_birth_date": born.isoformat() if born else None,
                "p_document_name": result.document_name,
                "p_document_issuer": result.document_issuer,
                "p_face_similarity": result.face_similarity,
                "p_face_threshold": face_threshold,
                "p_detected_pose": result.detected_pose,
                "p_model": model,
            },
        )
        _check_status(response, "recording a check")
        return response.json() is True

    # ---------------------------------------------------- 顔の照らし合わせ（設計判断 189）

    def claim_faces(self, limit: int, max_attempts: int) -> list[FaceJob]:
        response = self._client.post(
            "/rest/v1/rpc/claim_identity_faces",
            json={"p_limit": limit, "p_max_attempts": max_attempts},
        )
        _check_status(response, "claiming face matches")
        return [
            FaceJob(verification_id=row["verification_id"], selfie_path=row["selfie_path"])
            for row in response.json()
        ]

    def record_face(
        self, verification_id: str, face_id: str | None, matches: list[FaceHit]
    ) -> bool:
        response = self._client.post(
            "/rest/v1/rpc/record_identity_face",
            json={
                "p_verification_id": verification_id,
                "p_face_id": face_id,
                "p_matches": [{"face_id": m.face_id, "similarity": m.similarity} for m in matches],
            },
        )
        _check_status(response, "recording a face match")
        return response.json() is True

    def face_deletions(self, limit: int) -> list[FaceDeletion]:
        response = self._client.post(
            "/rest/v1/rpc/identity_face_deletions_due", json={"p_limit": limit}
        )
        _check_status(response, "listing face deletions")
        return [
            FaceDeletion(
                id=int(row["id"]),
                verification_id=row["verification_id"],
                face_id=row.get("face_id"),
            )
            for row in response.json()
        ]

    def finish_face_deletions(self, ids: list[int]) -> int:
        response = self._client.post(
            "/rest/v1/rpc/finish_identity_face_deletions", json={"p_ids": ids}
        )
        _check_status(response, "finishing face deletions")
        return int(response.json())


@dataclass
class AgeCheckReport:
    enabled: bool = True
    due: int = 0
    passed: int = 0
    review: int = 0
    errors: int = 0  # AWS・Bedrock・Supabase の失敗（間をおいてやり直す）
    skipped: int = 0  # 確かめている間に審査が済んだなど、結果を残さなかった数
    stopped: bool = False  # 失敗が続いたので、残りを次の回に回した

    @property
    def ok(self) -> bool:
        return not self.stopped


def _normalize(store: CheckStore, path: str) -> bytes | CheckResult:
    raw = store.download(path)
    if raw is None:
        return error_result("image_missing")
    try:
        return normalize_image(raw)
    except ImageUnreadable:
        return review_result("image_unreadable")


def check_one(
    item: DueCheck,
    store: CheckStore,
    reader: Reader,
    faces: FaceAnalyzer,
    today: date,
    face_threshold: float,
) -> CheckResult:
    """1件を確かめる。AWS や Bedrock の失敗は例外のまま返す（呼ぶ側が error として残す）。"""
    document = _normalize(store, item.storage_path)
    if isinstance(document, CheckResult):
        return document
    selfie: bytes | None = None
    if item.selfie_path:
        loaded = _normalize(store, item.selfie_path)
        if isinstance(loaded, CheckResult):
            return loaded
        selfie = loaded

    try:
        reading = reader.read_document(document, today)
    except ReaderRefused:
        return review_result("reader_refused")

    selfie_faces: SelfieFaces | None = None
    comparison: FaceComparison | None = None
    pose: PoseReading | None = None
    extra: list[str] = []
    if selfie is not None:
        selfie_faces = faces.selfie_faces(selfie)
        if selfie_faces.count == 1:
            comparison = faces.compare(selfie, document)
        try:
            pose = reader.read_pose(selfie)
        except ReaderRefused:
            extra.append("reader_refused")

    return decide(
        today=today,
        declared_birth_date=item.declared_birth_date,
        document=reading,
        expected_pose=item.selfie_pose,
        pose=pose,
        selfie=selfie_faces,
        comparison=comparison,
        face_threshold=face_threshold,
        extra_reasons=extra,
    )


def run_age_checks(
    store: CheckStore,
    reader: Reader,
    faces: FaceAnalyzer,
    *,
    face_threshold: float,
    batch_size: int,
    max_attempts: int,
    failure_limit: int,
    today: Callable[[], date] = lambda: datetime.now(JST).date(),
) -> AgeCheckReport:
    """審査待ちを取り出して確かめる。失敗が failure_limit 回続いたら、残りは次の回に回す。"""
    report = AgeCheckReport()
    items = store.due(batch_size, max_attempts)
    report.due = len(items)
    failures_in_a_row = 0
    for item in items:
        try:
            result = check_one(item, store, reader, faces, today(), face_threshold)
        except Exception as error:  # AWS・Bedrock・Storage の失敗は error として残す
            # 例外の中身（画像のパスなど）はログに出さず、種類だけを出す
            logger.warning(
                "age check failed: verification=%s error=%s",
                item.verification_id,
                type(error).__name__,
            )
            result = error_result("service_error")
        if result.outcome == "error":
            failures_in_a_row += 1
        else:
            failures_in_a_row = 0
        if store.record(item.verification_id, result, face_threshold, reader.model):
            if result.outcome == "pass":
                report.passed += 1
            elif result.outcome == "review":
                report.review += 1
            else:
                report.errors += 1
        else:
            report.skipped += 1
        logger.info(
            "age check: verification=%s outcome=%s reasons=%s",
            item.verification_id,
            result.outcome,
            ",".join(result.reasons) or "-",
        )
        if failures_in_a_row >= failure_limit:
            report.stopped = True
            break
    return report


def _summary(report: AgeCheckReport, faces: FaceReport) -> str:
    return json.dumps(
        {**asdict(report), "faces": asdict(faces), "ok": report.ok and faces.ok},
        ensure_ascii=False,
    )


def main(settings: Settings | None = None) -> None:
    import sentry_sdk

    from sakini_worker.age_check.collection import build_collection
    from sakini_worker.age_check.faces import build_faces
    from sakini_worker.age_check.reader import build_reader
    from sakini_worker.observability import configure_logging, init_sentry

    configure_logging()
    # 画像の URL（利用者の ID が入る）を、要求のたびにログへ出さない
    logging.getLogger("httpx").setLevel(logging.WARNING)
    settings = settings or get_settings()
    faces_enabled = bool(settings.face_match_collection)
    report = AgeCheckReport(enabled=settings.age_check_enabled)
    faces = FaceReport(enabled=faces_enabled)
    if not settings.age_check_enabled and not faces_enabled:
        print(_summary(report, faces))
        return
    init_sentry(settings, "age-check")
    store = SupabaseCheckStore(
        settings.supabase_url, settings.supabase_secret_key, settings.request_timeout_seconds
    )
    try:
        # 顔の照らし合わせを先に（費用が小さく、審査の画面に早く出したい）
        if faces_enabled:
            faces = run_face_matching(
                store,
                build_collection(
                    settings.age_check_aws_region,
                    settings.face_match_collection,
                    settings.face_match_similarity,
                    FACES_TIMEOUT,
                    MAX_RETRIES,
                ),
                batch_size=settings.age_check_batch_size,
                max_attempts=settings.age_check_max_attempts,
                failure_limit=settings.age_check_failure_limit,
            )
        if settings.age_check_enabled:
            report = run_age_checks(
                store,
                build_reader(
                    settings.age_check_aws_region,
                    settings.age_check_model,
                    READER_TIMEOUT,
                    MAX_RETRIES,
                ),
                build_faces(settings.age_check_aws_region, FACES_TIMEOUT, MAX_RETRIES),
                face_threshold=settings.age_check_face_similarity,
                batch_size=settings.age_check_batch_size,
                max_attempts=settings.age_check_max_attempts,
                failure_limit=settings.age_check_failure_limit,
            )
    except Exception:
        logger.exception("age checks failed")
        sentry_sdk.flush()
        sys.exit(1)
    finally:
        store.close()
    line = _summary(report, faces)
    logger.info("age checks finished: %s", line)
    print(line)
    if report.errors or report.stopped:
        sentry_sdk.capture_message(
            f"age checks: {report.errors} failed"
            + (" (stopped after repeated failures)" if report.stopped else ""),
            level="warning",
        )
    if faces.errors or not faces.ok:
        sentry_sdk.capture_message(
            f"face matching: {faces.errors} failed"
            + (" (stopped after repeated failures)" if faces.stopped else "")
            + (" (could not delete faces)" if faces.deletion_failed else ""),
            level="warning",
        )
    sentry_sdk.flush()
    # 失敗が続いて止めたときと、顔を消せなかったときは、タスクの失敗として運営に知らせる
    # （設定の誤りなど）
    sys.exit(0 if report.ok and faces.ok else 1)
