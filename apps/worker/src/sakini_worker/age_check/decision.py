"""機械の確認の結果を決める（設計判断 174）。外の呼び出しはせず、読み取った結果だけから決める。

pass：運営の目視の3つ（書類・顔・ポーズ）をすべて確かめられた
review：確かめられないことがある（理由を reasons に残し、運営の目視へ）
error：確認そのものができなかった（AWS や Bedrock の失敗など。間をおいてやり直す）
"""

from __future__ import annotations

from collections.abc import Sequence
from dataclasses import dataclass, field
from datetime import date
from typing import Literal

from sakini_worker.age_check.faces import FaceComparison, SelfieFaces
from sakini_worker.age_check.reader import DocumentReading, PoseReading

MINIMUM_AGE = 18

Outcome = Literal["pass", "review", "error"]

# 理由の言葉（管理画面の表示は apps/web/src/lib/age-check.ts と合わせる）
REVIEW_REASONS = (
    "not_identity_document",  # 身分証に見えない
    "document_name_unreadable",  # 書類の名称が読めない
    "issuer_unreadable",  # 発行者が読めない
    "birth_date_unreadable",  # 生年月日が読めない
    "birth_date_mismatch",  # 書類の生年月日が、申告と違う
    "under_age",  # 書類の生年月日では18歳未満
    "no_selfie",  # 自撮りがない申請（顔認証を始める前の申請）
    "selfie_no_face",  # 自撮りに顔が見つからない
    "selfie_multiple_faces",  # 自撮りに顔が2つ以上ある
    "selfie_face_covered",  # 自撮りの顔がサングラスや手などで隠れている
    "selfie_looks_young",  # 自撮りの推定年齢が18歳未満
    "selfie_photo_of_photo",  # 自撮りが、画面や紙の写真を撮ったものに見える
    "document_no_face",  # 書類に顔が見つからない
    "face_mismatch",  # 自撮りと書類の顔の似ている度合いが基準より低い
    "pose_mismatch",  # 指定と違うポーズ
    "pose_unclear",  # ポーズが分からない
    "reader_refused",  # Claude が答えなかった
    "image_unreadable",  # 画像を開けない
)
ERROR_REASONS = (
    "service_error",  # AWS・Bedrock・Supabase の失敗
    "image_missing",  # 画像が見つからない
)


def age_on(born: date, today: date) -> int:
    """満年齢（packages/shared の calculateAge と同じ数え方）。"""
    return today.year - born.year - ((today.month, today.day) < (born.month, born.day))


@dataclass
class CheckResult:
    outcome: Outcome
    reasons: list[str] = field(default_factory=list)
    document_birth_date: date | None = None
    document_name: str | None = None
    document_issuer: str | None = None
    face_similarity: float | None = None
    detected_pose: str | None = None


def error_result(reason: str) -> CheckResult:
    return CheckResult(outcome="error", reasons=[reason])


def review_result(reason: str) -> CheckResult:
    return CheckResult(outcome="review", reasons=[reason])


def decide(
    *,
    today: date,
    declared_birth_date: date | None,
    document: DocumentReading,
    expected_pose: str | None,
    pose: PoseReading | None,
    selfie: SelfieFaces | None,
    comparison: FaceComparison | None,
    face_threshold: float,
    extra_reasons: Sequence[str] = (),
) -> CheckResult:
    """読み取った結果から決める。

    selfie が None なのは自撮りのない申請。pose・comparison が None なのは、確かめなかったか
    確かめられなかったとき（その理由は extra_reasons で渡す。例：手の形で Claude が答えなかった）。
    """
    reasons: list[str] = list(extra_reasons)

    # 1. 書類：名称・発行者・生年月日が読め、生年月日が申告と同じで18歳以上
    if not document.is_identity_document:
        reasons.append("not_identity_document")
    if document.document_name is None:
        reasons.append("document_name_unreadable")
    if document.issuer is None:
        reasons.append("issuer_unreadable")
    if document.birth_date is None:
        reasons.append("birth_date_unreadable")
    else:
        if declared_birth_date is None or document.birth_date != declared_birth_date:
            reasons.append("birth_date_mismatch")
        if age_on(document.birth_date, today) < MINIMUM_AGE:
            reasons.append("under_age")

    # 2. 顔：自撮りに顔が1つだけあり、隠れておらず、書類の顔と基準以上に似ている
    if selfie is None:
        reasons.append("no_selfie")
    elif selfie.count == 0:
        reasons.append("selfie_no_face")
    elif selfie.count > 1:
        reasons.append("selfie_multiple_faces")
    else:
        if selfie.covered:
            reasons.append("selfie_face_covered")
        if selfie.looks_young:
            reasons.append("selfie_looks_young")
        if comparison is not None:
            if not comparison.document_face_found or comparison.similarity is None:
                reasons.append("document_no_face")
            elif comparison.similarity < face_threshold:
                reasons.append("face_mismatch")

    # 3. ポーズ：指定したポーズになっている
    if selfie is not None and pose is not None:
        if pose.photo_of_photo:
            reasons.append("selfie_photo_of_photo")
        if pose.pose in ("none", "unclear"):
            reasons.append("pose_unclear")
        elif expected_pose is None or pose.pose != expected_pose:
            reasons.append("pose_mismatch")

    return CheckResult(
        outcome="review" if reasons else "pass",
        reasons=reasons,
        document_birth_date=document.birth_date,
        document_name=document.document_name,
        document_issuer=document.issuer,
        face_similarity=None if comparison is None else comparison.similarity,
        detected_pose=None if pose is None else pose.pose,
    )
