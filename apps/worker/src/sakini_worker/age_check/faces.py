"""自撮りの顔の検出と、書類の顔との照合（Amazon Rekognition。東京。設計判断 174）。

DetectFaces で自撮りの顔の数・隠れ・推定年齢を見て、CompareFaces で書類の写真の顔と比べる。
画像は Rekognition に送るだけで、顔の特徴（コレクション）は保存しない。
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any, Protocol

from botocore.exceptions import ClientError

# この確からしさ（0〜100）より低い顔は、顔として数えない（ぼけた背景の人など）
FACE_CONFIDENCE = 90.0
# サングラス・手などで顔が隠れているとみなす確からしさ
COVERED_CONFIDENCE = 80.0
MINIMUM_AGE = 18


@dataclass(frozen=True)
class SelfieFaces:
    count: int
    covered: bool  # サングラスや手などで顔が隠れている
    looks_young: bool  # 推定年齢の幅の上の端が18歳未満


@dataclass(frozen=True)
class FaceComparison:
    document_face_found: bool
    similarity: float | None  # 書類に顔が見つからなければ None


class FaceAnalyzer(Protocol):
    def selfie_faces(self, image: bytes) -> SelfieFaces: ...

    def compare(self, selfie: bytes, document: bytes) -> FaceComparison: ...


def _flag(detail: dict[str, Any], key: str) -> bool:
    value = detail.get(key) or {}
    return bool(value.get("Value")) and float(value.get("Confidence", 0)) >= COVERED_CONFIDENCE


class RekognitionFaces:
    """client は boto3 の rekognition のクライアント（テストでは差し替える）。"""

    def __init__(self, client: Any) -> None:
        self._client = client

    def selfie_faces(self, image: bytes) -> SelfieFaces:
        response = self._client.detect_faces(
            Image={"Bytes": image}, Attributes=["AGE_RANGE", "SUNGLASSES", "FACE_OCCLUDED"]
        )
        faces = [
            face
            for face in response.get("FaceDetails", [])
            if float(face.get("Confidence", 0)) >= FACE_CONFIDENCE
        ]
        if len(faces) != 1:
            return SelfieFaces(count=len(faces), covered=False, looks_young=False)
        face = faces[0]
        high = (face.get("AgeRange") or {}).get("High")
        return SelfieFaces(
            count=1,
            covered=_flag(face, "Sunglasses") or _flag(face, "FaceOccluded"),
            looks_young=high is not None and int(high) < MINIMUM_AGE,
        )

    def compare(self, selfie: bytes, document: bytes) -> FaceComparison:
        # 似ている度合いをそのまま残すため、下限を0にして書類の顔をすべて比べる
        try:
            response = self._client.compare_faces(
                SourceImage={"Bytes": selfie},
                TargetImage={"Bytes": document},
                SimilarityThreshold=0,
                QualityFilter="AUTO",
            )
        except ClientError as error:
            # 顔が見つからない画像は InvalidParameterException になる。自撮りの顔は先に1つと
            # 確かめているので、書類に顔がないものとして扱う
            if error.response.get("Error", {}).get("Code") == "InvalidParameterException":
                return FaceComparison(document_face_found=False, similarity=None)
            raise
        matches = response.get("FaceMatches", [])
        found = bool(matches or response.get("UnmatchedFaces"))
        best = max((float(m.get("Similarity", 0)) for m in matches), default=None)
        return FaceComparison(
            document_face_found=found, similarity=None if best is None else round(best, 2)
        )


def build_faces(region: str, timeout: float, max_retries: int) -> RekognitionFaces:
    """タスクのロールの権限で Rekognition を呼ぶ。"""
    import boto3
    from botocore.config import Config

    client = boto3.client(
        "rekognition",
        region_name=region,
        config=Config(
            connect_timeout=10,
            read_timeout=timeout,
            retries={"max_attempts": max_retries + 1, "mode": "standard"},
        ),
    )
    return RekognitionFaces(client)
