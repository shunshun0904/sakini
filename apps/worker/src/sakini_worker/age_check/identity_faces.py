"""年齢確認の自撮りの顔の数値で、同じ人の二重登録を見つける（設計判断 189）。

年齢確認のタスク（python -m sakini_worker.age_check）の中で、機械の確認より先に動く。

1. 消す順番待ち（却下した申請・ふつうに退会した人）の顔を、Rekognition のコレクションから消す
2. 審査待ちの申請の自撮りを、コレクションの顔と照らし合わせてから、自撮りの顔を登録する。
   結果は DB に残し、審査の画面に「同じ人の可能性」として出す（同じ人かを決めるのは運営）

書類と自撮りの画像は審査が済むと消すので、顔の登録は審査待ちのうちに行う。画像はメモリの中だけで扱い、
ファイルにもログにも残さない。ログに出すのは申請の ID と件数だけ。
"""

from __future__ import annotations

import logging
from dataclasses import dataclass
from typing import Protocol

from sakini_worker.age_check.collection import FaceCollection, FaceHit
from sakini_worker.age_check.images import ImageUnreadable, normalize_image

logger = logging.getLogger(__name__)

# 1回に消す顔の数の上限（順番待ちが多いときは、次の回に回す）
DELETION_BATCH = 1000


@dataclass(frozen=True)
class FaceJob:
    """照らし合わせる申請（DB 関数 claim_identity_faces の1行）。"""

    verification_id: str
    selfie_path: str


@dataclass(frozen=True)
class FaceDeletion:
    """Rekognition から消す顔（DB 関数 identity_face_deletions_due の1行）。"""

    id: int
    verification_id: str
    face_id: str | None  # None なら、登録の途中で止まった分（申請の ID で探して消す）


class FaceStore(Protocol):
    def claim_faces(self, limit: int, max_attempts: int) -> list[FaceJob]: ...

    def download(self, path: str) -> bytes | None:
        """画像を取り出す。見つからなければ None。"""
        ...

    def record_face(
        self, verification_id: str, face_id: str | None, matches: list[FaceHit]
    ) -> bool:
        """結果を残す。却下・退会で行が消えていた、またはほかのタスクが先に残していたら False。"""
        ...

    def face_deletions(self, limit: int) -> list[FaceDeletion]: ...

    def finish_face_deletions(self, ids: list[int]) -> int: ...


@dataclass
class FaceReport:
    enabled: bool = True
    deleted: int = 0  # Rekognition から消して、順番待ちから外した数
    deletion_failed: bool = False  # 消すのに失敗した（権限の誤りなど。運営に知らせる）
    due: int = 0
    indexed: int = 0  # 顔を登録した申請の数
    no_face: int = 0  # 自撮りから顔の数値を作れなかった申請の数
    matched: int = 0  # 似ている顔が見つかった申請の数
    errors: int = 0  # AWS・Supabase の失敗（間をおいてやり直す）
    skipped: int = 0  # 照らし合わせている間に却下・退会された数
    stopped: bool = False  # 失敗が続いたので、残りを次の回に回した

    @property
    def ok(self) -> bool:
        return not self.stopped and not self.deletion_failed


def delete_queued_faces(store: FaceStore, collection: FaceCollection, limit: int) -> int:
    """消す順番待ちの顔を Rekognition から消し、消し終えた分を順番待ちから外す。外した数を返す。"""
    items = store.face_deletions(limit)
    finished: list[int] = []
    known = [item for item in items if item.face_id]
    if known:
        gone = collection.delete(sorted({item.face_id for item in known if item.face_id}))
        finished += [item.id for item in known if item.face_id in gone]
    lookups = [item for item in items if not item.face_id]
    if lookups:
        # 登録の途中で止まった分：顔の ID が分からないので、外部の ID（申請の ID）で探して消す
        found = collection.find({item.verification_id for item in lookups})
        gone = collection.delete(sorted(found)) if found else set()
        left = {found[face_id] for face_id in found if face_id not in gone}
        finished += [item.id for item in lookups if item.verification_id not in left]
    return store.finish_face_deletions(finished) if finished else 0


def _selfie(store: FaceStore, path: str) -> bytes | None:
    raw = store.download(path)
    if raw is None:
        return None
    try:
        return normalize_image(raw)
    except ImageUnreadable:
        return None


def match_one(job: FaceJob, store: FaceStore, collection: FaceCollection) -> tuple[str, int]:
    """1件を照らし合わせて結果を残す。結果の種類（indexed・no_face・skipped）と、似ている顔の数を返す。
    AWS や Supabase の失敗は例外のまま返す（呼ぶ側が error として数え、次の回にやり直す）。"""
    image = _selfie(store, job.selfie_path)
    hits = collection.search(image) if image is not None else None
    if image is None or hits is None:
        # 画像がない・開けない・顔が見つからない：照らし合わせられなかったことを残す（やり直さない）
        return ("no_face" if store.record_face(job.verification_id, None, []) else "skipped"), 0

    # 前の回に登録したまま止まった顔があれば、登録し直さずに使う（同じ申請の顔を2つ残さない）
    own = [hit.face_id for hit in hits if hit.external_id == job.verification_id]
    others = [hit for hit in hits if hit.external_id != job.verification_id]
    face_id = own[0] if own else collection.index(image, job.verification_id)
    extra = own[1:]
    if store.record_face(job.verification_id, face_id, others):
        if extra:
            collection.delete(extra)
        return ("indexed" if face_id else "no_face"), len(others)
    # 照らし合わせている間に却下・退会された：登録した顔をすぐ消す（消せなくても、DB の順番待ちが
    # 申請の ID で探して消す）
    registered = [face for face in [face_id, *extra] if face]
    if registered:
        collection.delete(registered)
    return "skipped", 0


def run_face_matching(
    store: FaceStore,
    collection: FaceCollection,
    *,
    batch_size: int,
    max_attempts: int,
    failure_limit: int,
) -> FaceReport:
    """消す順番待ちを片付けてから、審査待ちの申請を照らし合わせる。失敗が failure_limit 回続いたら、
    残りは次の回に回す。"""
    report = FaceReport()
    try:
        report.deleted = delete_queued_faces(store, collection, DELETION_BATCH)
    except (
        Exception
    ) as error:  # 消せない状態が続くと退会した人の顔が残るので、タスクの失敗として知らせる
        logger.warning("face deletions failed: error=%s", type(error).__name__)
        report.deletion_failed = True

    jobs = store.claim_faces(batch_size, max_attempts)
    report.due = len(jobs)
    failures_in_a_row = 0
    for job in jobs:
        try:
            outcome, matches = match_one(job, store, collection)
        except Exception as error:  # AWS・Storage・DB の失敗（例外の中身は出さず、種類だけ）
            logger.warning(
                "face match failed: verification=%s error=%s",
                job.verification_id,
                type(error).__name__,
            )
            report.errors += 1
            failures_in_a_row += 1
            if failures_in_a_row >= failure_limit:
                report.stopped = True
                break
            continue
        failures_in_a_row = 0
        if outcome == "indexed":
            report.indexed += 1
        elif outcome == "no_face":
            report.no_face += 1
        else:
            report.skipped += 1
        if matches:
            report.matched += 1
        logger.info(
            "face match: verification=%s outcome=%s matches=%d",
            job.verification_id,
            outcome,
            matches,
        )
    return report
