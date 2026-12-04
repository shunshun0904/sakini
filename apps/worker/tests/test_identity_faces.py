"""年齢確認の自撮りの顔の数値での二重登録の照らし合わせ（設計判断 189）。

Rekognition と Supabase は偽物に差し替える。
"""

from __future__ import annotations

import io
import json
from typing import Any

import httpx
import pytest
from botocore.exceptions import ClientError
from PIL import Image

from sakini_worker.age_check import collection as collection_module
from sakini_worker.age_check import job
from sakini_worker.age_check.collection import FaceHit, RekognitionCollection
from sakini_worker.age_check.identity_faces import (
    FaceDeletion,
    FaceJob,
    FaceReport,
    delete_queued_faces,
    match_one,
    run_face_matching,
)
from sakini_worker.config import Settings


def _jpeg() -> bytes:
    buffer = io.BytesIO()
    Image.new("RGB", (40, 20), (200, 180, 160)).save(buffer, "JPEG")
    return buffer.getvalue()


SELFIE = _jpeg()


class FakeCollection:
    """コレクションの偽物。faces は 顔の ID → 外部の ID。"""

    def __init__(
        self, hits: list[FaceHit] | None = None, faces: dict[str, str] | None = None
    ) -> None:
        self.hits = hits
        self.faces = dict(faces or {})
        self.calls: list[tuple[str, Any]] = []
        self.fail: Exception | None = None
        self.undeletable: set[str] = set()
        self.next_id = 0

    def search(self, image: bytes) -> list[FaceHit] | None:
        self.calls.append(("search", None))
        if self.fail:
            raise self.fail
        return self.hits

    def index(self, image: bytes, external_id: str) -> str | None:
        self.calls.append(("index", external_id))
        self.next_id += 1
        face_id = f"new-{self.next_id}"
        self.faces[face_id] = external_id
        return face_id

    def delete(self, face_ids: list[str]) -> set[str]:
        self.calls.append(("delete", list(face_ids)))
        gone = {face_id for face_id in face_ids if face_id not in self.undeletable}
        for face_id in gone:
            self.faces.pop(face_id, None)
        return gone

    def find(self, external_ids: set[str]) -> dict[str, str]:
        self.calls.append(("find", sorted(external_ids)))
        return {face: ext for face, ext in self.faces.items() if ext in external_ids}


class FakeStore:
    def __init__(self, jobs: list[FaceJob] | None = None) -> None:
        self.jobs = jobs or []
        self.images: dict[str, bytes] = {job.selfie_path: SELFIE for job in self.jobs}
        self.records: list[tuple[str, str | None, list[FaceHit]]] = []
        self.record_answer = True
        self.deletions: list[FaceDeletion] = []
        self.finished: list[int] = []

    def claim_faces(self, limit: int, max_attempts: int) -> list[FaceJob]:
        return self.jobs[:limit]

    def download(self, path: str) -> bytes | None:
        return self.images.get(path)

    def record_face(
        self, verification_id: str, face_id: str | None, matches: list[FaceHit]
    ) -> bool:
        self.records.append((verification_id, face_id, list(matches)))
        return self.record_answer

    def face_deletions(self, limit: int) -> list[FaceDeletion]:
        return self.deletions[:limit]

    def finish_face_deletions(self, ids: list[int]) -> int:
        self.finished += ids
        return len(ids)


def _job(n: int = 1) -> FaceJob:
    return FaceJob(verification_id=f"v{n}", selfie_path=f"u{n}/selfie.jpg")


def _run(store: FakeStore, collection: FakeCollection, failure_limit: int = 3) -> FaceReport:
    return run_face_matching(
        store, collection, batch_size=20, max_attempts=3, failure_limit=failure_limit
    )


# ---------------------------------------------------------------- 照らし合わせ


def test_searches_before_indexing_and_records_similar_faces() -> None:
    other = FaceHit(face_id="f-b", external_id="v-b", similarity=99.1)
    collection = FakeCollection(hits=[other])
    store = FakeStore([_job()])

    report = _run(store, collection)

    assert [name for name, _ in collection.calls] == ["search", "index"]
    assert collection.calls[1] == ("index", "v1")  # 外部の ID は申請の ID
    assert store.records == [("v1", "new-1", [other])]
    assert (report.due, report.indexed, report.matched, report.no_face, report.errors) == (
        1,
        1,
        1,
        0,
        0,
    )
    assert report.ok


def test_reuses_a_face_left_by_an_earlier_attempt() -> None:
    # 前の回に登録したまま止まった顔（外部の ID が同じ申請）は、登録し直さずに使い、2つ目以降は消す
    own = FaceHit(face_id="f-old", external_id="v1", similarity=99.9)
    own_again = FaceHit(face_id="f-older", external_id="v1", similarity=99.8)
    other = FaceHit(face_id="f-b", external_id="v-b", similarity=93.0)
    collection = FakeCollection(
        hits=[own, own_again, other], faces={"f-old": "v1", "f-older": "v1"}
    )
    store = FakeStore([_job()])

    outcome = match_one(_job(), store, collection)

    assert outcome == ("indexed", 1)
    assert ("index", "v1") not in collection.calls
    assert store.records == [("v1", "f-old", [other])]
    assert collection.calls[-1] == ("delete", ["f-older"])


@pytest.mark.parametrize("missing", ["no_face", "no_image", "unreadable"])
def test_records_that_no_face_could_be_matched(missing: str) -> None:
    collection = FakeCollection(hits=None if missing == "no_face" else [])
    store = FakeStore([_job()])
    if missing == "no_image":
        store.images.clear()
    if missing == "unreadable":
        store.images["u1/selfie.jpg"] = b"not an image"

    report = _run(store, collection)

    assert store.records == [("v1", None, [])]
    assert ("index", "v1") not in collection.calls
    assert (report.no_face, report.indexed) == (1, 0)


def test_deletes_the_new_face_when_the_application_was_closed_meanwhile() -> None:
    # 照らし合わせている間に却下・退会された（DB が結果を受け付けない）ら、登録した顔をすぐ消す
    collection = FakeCollection(hits=[])
    store = FakeStore([_job()])
    store.record_answer = False

    report = _run(store, collection)

    assert collection.calls[-1] == ("delete", ["new-1"])
    assert collection.faces == {}
    assert (report.skipped, report.indexed) == (1, 0)


def test_counts_failures_and_stops_after_repeated_failures() -> None:
    collection = FakeCollection(hits=[])
    collection.fail = RuntimeError("aws is down")
    store = FakeStore([_job(1), _job(2), _job(3), _job(4)])

    report = _run(store, collection, failure_limit=2)

    assert report.errors == 2
    assert report.stopped
    assert not report.ok
    assert store.records == []  # 結果を残さないので、次の回にやり直す


# ---------------------------------------------------------------- 消す順番待ち


def test_deletes_queued_faces_and_finishes_only_what_was_deleted() -> None:
    collection = FakeCollection(faces={"f-d": "v-d", "f-g": "v-g", "f-stuck": "v-u"})
    collection.undeletable = {"f-g"}
    store = FakeStore()
    store.deletions = [
        FaceDeletion(id=1, verification_id="v-d", face_id="f-d"),
        FaceDeletion(
            id=2, verification_id="v-g", face_id="f-g"
        ),  # 消せなかった（次の回にやり直す）
        FaceDeletion(id=3, verification_id="v-u", face_id=None),  # 登録の途中で止まった分
        FaceDeletion(id=4, verification_id="v-x", face_id=None),  # 登録されていなかった
    ]

    assert delete_queued_faces(store, collection, 100) == 3

    assert store.finished == [1, 3, 4]
    assert ("find", ["v-u", "v-x"]) in collection.calls
    assert collection.faces == {"f-g": "v-g"}


def test_does_not_list_faces_without_unfinished_registrations() -> None:
    collection = FakeCollection(faces={"f-d": "v-d"})
    store = FakeStore()
    store.deletions = [FaceDeletion(id=1, verification_id="v-d", face_id="f-d")]

    delete_queued_faces(store, collection, 100)

    assert [name for name, _ in collection.calls] == ["delete"]


def test_a_failed_deletion_fails_the_task_but_matching_still_runs() -> None:
    class Broken(FakeCollection):
        def delete(self, face_ids: list[str]) -> set[str]:
            raise RuntimeError("access denied")

    collection = Broken(hits=[])
    store = FakeStore([_job()])
    store.deletions = [FaceDeletion(id=1, verification_id="v-d", face_id="f-d")]

    report = _run(store, collection)

    assert report.deletion_failed
    assert not report.ok  # 退会した人の顔が残り続けないよう、タスクの失敗として知らせる
    assert report.indexed == 1


# ---------------------------------------------------------------- Rekognition の呼び方


class FakeRekognition:
    def __init__(self) -> None:
        self.calls: list[tuple[str, dict[str, Any]]] = []
        self.search_error: Exception | None = None
        self.pages: list[dict[str, Any]] = []

    def search_faces_by_image(self, **kwargs: Any) -> dict[str, Any]:
        self.calls.append(("search_faces_by_image", kwargs))
        if self.search_error:
            raise self.search_error
        return {
            "FaceMatches": [
                {"Similarity": 91.234, "Face": {"FaceId": "f-2", "ExternalImageId": "v-2"}},
                {"Similarity": 99.876, "Face": {"FaceId": "f-1", "ExternalImageId": "v-1"}},
                {"Similarity": 95.0, "Face": {}},
            ]
        }

    def index_faces(self, **kwargs: Any) -> dict[str, Any]:
        self.calls.append(("index_faces", kwargs))
        return {"FaceRecords": [{"Face": {"FaceId": "f-new"}}], "UnindexedFaces": []}

    def delete_faces(self, **kwargs: Any) -> dict[str, Any]:
        self.calls.append(("delete_faces", kwargs))
        ids = kwargs["FaceIds"]
        return {
            "DeletedFaces": [face for face in ids if face != "f-gone" and face != "f-user"],
            "UnsuccessfulFaceDeletions": [
                {"FaceId": face, "Reasons": ["FACE_NOT_FOUND"]} for face in ids if face == "f-gone"
            ]
            + [
                {"FaceId": face, "Reasons": ["ASSOCIATED_TO_AN_EXISTING_USER"]}
                for face in ids
                if face == "f-user"
            ],
        }

    def list_faces(self, **kwargs: Any) -> dict[str, Any]:
        self.calls.append(("list_faces", kwargs))
        return self.pages.pop(0)


def _client_error(code: str) -> ClientError:
    return ClientError({"Error": {"Code": code, "Message": "x"}}, "SearchFacesByImage")


def test_search_uses_the_threshold_and_sorts_by_similarity() -> None:
    client = FakeRekognition()
    hits = RekognitionCollection(client, "sakini-faces", 90.0).search(b"img")

    assert hits == [
        FaceHit(face_id="f-1", external_id="v-1", similarity=99.88),
        FaceHit(face_id="f-2", external_id="v-2", similarity=91.23),
    ]
    _, kwargs = client.calls[0]
    assert kwargs == {
        "CollectionId": "sakini-faces",
        "Image": {"Bytes": b"img"},
        "MaxFaces": collection_module.MAX_MATCHES,
        "FaceMatchThreshold": 90.0,
        "QualityFilter": "AUTO",
    }


def test_search_returns_none_when_the_image_has_no_face() -> None:
    client = FakeRekognition()
    client.search_error = _client_error("InvalidParameterException")
    assert RekognitionCollection(client, "c", 90.0).search(b"img") is None

    client.search_error = _client_error("AccessDeniedException")
    with pytest.raises(ClientError):
        RekognitionCollection(client, "c", 90.0).search(b"img")


def test_index_registers_the_largest_face_with_the_application_id() -> None:
    client = FakeRekognition()
    assert RekognitionCollection(client, "c", 90.0).index(b"img", "v-9") == "f-new"
    _, kwargs = client.calls[0]
    assert kwargs["ExternalImageId"] == "v-9"
    assert kwargs["MaxFaces"] == 1
    assert kwargs["QualityFilter"] == "AUTO"


def test_delete_treats_missing_faces_as_deleted_and_splits_large_requests(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(collection_module, "PAGE_SIZE", 2)
    client = FakeRekognition()
    done = RekognitionCollection(client, "c", 90.0).delete(["f-1", "f-gone", "f-user"])

    assert done == {"f-1", "f-gone"}
    assert [kwargs["FaceIds"] for _, kwargs in client.calls] == [["f-1", "f-gone"], ["f-user"]]


def test_find_pages_through_the_collection() -> None:
    client = FakeRekognition()
    client.pages = [
        {
            "Faces": [
                {"FaceId": "f-1", "ExternalImageId": "v-1"},
                {"FaceId": "f-2", "ExternalImageId": "v-2"},
            ],
            "NextToken": "t",
        },
        {"Faces": [{"FaceId": "f-3", "ExternalImageId": "v-1"}]},
    ]

    found = RekognitionCollection(client, "c", 90.0).find({"v-1"})

    assert found == {"f-1": "v-1", "f-3": "v-1"}
    assert "NextToken" not in client.calls[0][1]
    assert client.calls[1][1]["NextToken"] == "t"


# ---------------------------------------------------------------- Supabase の呼び方


class FakeSupabase:
    def __init__(self) -> None:
        self.bodies: dict[str, Any] = {}

    def handle(self, request: httpx.Request) -> httpx.Response:
        assert request.headers["apikey"] == "secret"
        path = request.url.raw_path.decode()
        self.bodies[path] = json.loads(request.content or b"null")
        if path == "/rest/v1/rpc/claim_identity_faces":
            return httpx.Response(
                200, json=[{"verification_id": "v1", "selfie_path": "u1/selfie.jpg"}]
            )
        if path == "/rest/v1/rpc/record_identity_face":
            return httpx.Response(200, json=True)
        if path == "/rest/v1/rpc/identity_face_deletions_due":
            return httpx.Response(
                200,
                json=[
                    {"id": 7, "verification_id": "v-d", "face_id": "f-d"},
                    {"id": 8, "verification_id": "v-u", "face_id": None},
                ],
            )
        if path == "/rest/v1/rpc/finish_identity_face_deletions":
            return httpx.Response(200, json=2)
        return httpx.Response(500, text="boom")


def test_supabase_store_calls_the_face_functions() -> None:
    fake = FakeSupabase()
    store = job.SupabaseCheckStore(
        "http://supabase.test/", "secret", transport=httpx.MockTransport(fake.handle)
    )

    assert store.claim_faces(20, 3) == [FaceJob(verification_id="v1", selfie_path="u1/selfie.jpg")]
    assert fake.bodies["/rest/v1/rpc/claim_identity_faces"] == {"p_limit": 20, "p_max_attempts": 3}

    assert store.record_face(
        "v1", "f-1", [FaceHit(face_id="f-b", external_id="v-b", similarity=98.5)]
    )
    assert fake.bodies["/rest/v1/rpc/record_identity_face"] == {
        "p_verification_id": "v1",
        "p_face_id": "f-1",
        "p_matches": [{"face_id": "f-b", "similarity": 98.5}],
    }

    assert store.face_deletions(100) == [
        FaceDeletion(id=7, verification_id="v-d", face_id="f-d"),
        FaceDeletion(id=8, verification_id="v-u", face_id=None),
    ]
    assert store.finish_face_deletions([7, 8]) == 2
    assert fake.bodies["/rest/v1/rpc/finish_identity_face_deletions"] == {"p_ids": [7, 8]}


# ---------------------------------------------------------------- タスク


def test_main_runs_only_face_matching_when_the_machine_check_is_off(
    monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    store = FakeStore([_job()])
    store.close = lambda: None  # type: ignore[attr-defined]
    built: dict[str, Any] = {}

    def fake_build(region: str, collection_id: str, threshold: float, *_: Any) -> FakeCollection:
        built.update(region=region, collection_id=collection_id, threshold=threshold)
        return FakeCollection(hits=[])

    monkeypatch.setattr(job, "SupabaseCheckStore", lambda *args, **kwargs: store)
    monkeypatch.setattr(collection_module, "build_collection", fake_build)
    monkeypatch.setattr(
        job, "run_age_checks", lambda *a, **k: pytest.fail("機械の確認は止めている")
    )

    with pytest.raises(SystemExit) as exited:
        job.main(
            Settings(
                age_check_enabled=False,
                face_match_collection="sakini-production-faces",
                face_match_similarity=92.5,
                supabase_secret_key="secret",
            )
        )

    assert exited.value.code == 0
    report = json.loads(capsys.readouterr().out.strip().splitlines()[-1])
    assert report["enabled"] is False
    assert report["faces"]["enabled"] is True
    assert report["faces"]["indexed"] == 1
    assert report["ok"] is True
    assert built == {
        "region": "ap-northeast-1",
        "collection_id": "sakini-production-faces",
        "threshold": 92.5,
    }


def test_main_does_nothing_while_both_are_off(capsys: pytest.CaptureFixture[str]) -> None:
    job.main(Settings(age_check_enabled=False, face_match_collection=""))
    report = json.loads(capsys.readouterr().out)
    assert report["enabled"] is False
    assert report["faces"]["enabled"] is False
    assert report["ok"] is True
