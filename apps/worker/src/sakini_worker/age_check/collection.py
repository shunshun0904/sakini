"""年齢確認の自撮りの顔を、Amazon Rekognition（東京）のコレクションで照らし合わせて登録する。

設計判断 189。SearchFacesByImage で、コレクションの顔のうち似ているもの（基準の度合い以上）を
探し、IndexFaces で自撮りのいちばん大きい顔を登録する。どちらも画像は要求の中で渡すだけで、
コレクションに残るのは顔の特徴の数値だけ。顔の外部の ID（ExternalImageId）には年齢確認の申請の
ID を入れ、登録の途中で止まった顔を探して消せるようにする。
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any, Protocol

from botocore.exceptions import ClientError

# 1回の照らし合わせで返す似ている顔の数の上限（似ている順。審査の画面にも出し切れる数）
MAX_MATCHES = 20
# DeleteFaces と ListFaces が1回に扱える顔の数（Rekognition の上限）
PAGE_SIZE = 4096


@dataclass(frozen=True)
class FaceHit:
    """コレクションの中の似ている顔。"""

    face_id: str
    external_id: str | None  # 登録したときの申請の ID
    similarity: float  # 0〜100


class FaceCollection(Protocol):
    def search(self, image: bytes) -> list[FaceHit] | None:
        """似ている顔を、似ている順に返す。画像に顔が見つからなければ None。"""
        ...

    def index(self, image: bytes, external_id: str) -> str | None:
        """いちばん大きい顔を登録して、顔の ID を返す。登録できる顔がなければ None。"""
        ...

    def delete(self, face_ids: list[str]) -> set[str]:
        """顔を消す。消せた顔と、もうなかった顔の ID を返す。"""
        ...

    def find(self, external_ids: set[str]) -> dict[str, str]:
        """外部の ID（申請の ID）が external_ids のどれかである顔を探す（顔の ID → 外部の ID）。"""
        ...


def _no_face(error: ClientError) -> bool:
    # 顔が見つからない画像は InvalidParameterException になる
    return error.response.get("Error", {}).get("Code") == "InvalidParameterException"


class RekognitionCollection:
    """client は boto3 の rekognition のクライアント（テストでは差し替える）。"""

    def __init__(self, client: Any, collection_id: str, threshold: float) -> None:
        self._client = client
        self._collection_id = collection_id
        self._threshold = threshold

    def search(self, image: bytes) -> list[FaceHit] | None:
        try:
            response = self._client.search_faces_by_image(
                CollectionId=self._collection_id,
                Image={"Bytes": image},
                MaxFaces=MAX_MATCHES,
                FaceMatchThreshold=self._threshold,
                QualityFilter="AUTO",
            )
        except ClientError as error:
            if _no_face(error):
                return None
            raise
        hits = [
            FaceHit(
                face_id=face["FaceId"],
                external_id=face.get("ExternalImageId"),
                similarity=round(float(match.get("Similarity", 0)), 2),
            )
            for match in response.get("FaceMatches", [])
            if (face := match.get("Face") or {}).get("FaceId")
        ]
        return sorted(hits, key=lambda hit: hit.similarity, reverse=True)

    def index(self, image: bytes, external_id: str) -> str | None:
        try:
            response = self._client.index_faces(
                CollectionId=self._collection_id,
                Image={"Bytes": image},
                ExternalImageId=external_id,
                MaxFaces=1,
                QualityFilter="AUTO",
            )
        except ClientError as error:
            if _no_face(error):
                return None
            raise
        for record in response.get("FaceRecords", []):
            face_id = (record.get("Face") or {}).get("FaceId")
            if face_id:
                return str(face_id)
        return None

    def delete(self, face_ids: list[str]) -> set[str]:
        done: set[str] = set()
        for start in range(0, len(face_ids), PAGE_SIZE):
            response = self._client.delete_faces(
                CollectionId=self._collection_id, FaceIds=face_ids[start : start + PAGE_SIZE]
            )
            done.update(response.get("DeletedFaces", []))
            for failure in response.get("UnsuccessfulFaceDeletions", []):
                if "FACE_NOT_FOUND" in (failure.get("Reasons") or []) and failure.get("FaceId"):
                    done.add(failure["FaceId"])
        return done

    def find(self, external_ids: set[str]) -> dict[str, str]:
        found: dict[str, str] = {}
        request: dict[str, Any] = {"CollectionId": self._collection_id, "MaxResults": PAGE_SIZE}
        while True:
            response = self._client.list_faces(**request)
            for face in response.get("Faces", []):
                external_id = face.get("ExternalImageId")
                if external_id in external_ids and face.get("FaceId"):
                    found[face["FaceId"]] = external_id
            token = response.get("NextToken")
            if not token:
                return found
            request["NextToken"] = token


def build_collection(
    region: str, collection_id: str, threshold: float, timeout: float, max_retries: int
) -> RekognitionCollection:
    """タスクのロールの権限で、決めたコレクションだけを扱う。"""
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
    return RekognitionCollection(client, collection_id, threshold)
