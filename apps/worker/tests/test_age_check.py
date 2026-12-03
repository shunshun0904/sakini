"""年齢確認の機械の確認（設計判断 174）：画像のそろえ方・読み取り・顔の照合・判定・ジョブの流れ。

AWS（Rekognition）と Bedrock（Claude）と Supabase は偽物に差し替える。
"""

from __future__ import annotations

import io
import json
from dataclasses import replace
from datetime import date
from types import SimpleNamespace
from typing import Any

import httpx
import pytest
from botocore.exceptions import ClientError
from PIL import Image

from sakini_worker.age_check import decision as dc
from sakini_worker.age_check import images, job
from sakini_worker.age_check.faces import FaceComparison, RekognitionFaces, SelfieFaces
from sakini_worker.age_check.images import MAX_EDGE, ImageUnreadable, normalize_image
from sakini_worker.age_check.reader import (
    BedrockReader,
    DocumentOutput,
    DocumentReading,
    PoseOutput,
    PoseReading,
    ReaderFailed,
    ReaderRefused,
    birth_date_of,
)
from sakini_worker.config import Settings

TODAY = date(2026, 12, 3)
BORN = date(1995, 4, 2)


def _image(fmt: str = "JPEG", size: tuple[int, int] = (40, 20), **save: Any) -> bytes:
    buffer = io.BytesIO()
    mode = "RGBA" if fmt == "PNG" else "RGB"
    Image.new(mode, size, (200, 100, 50, 128)[: len(mode)]).save(buffer, format=fmt, **save)
    return buffer.getvalue()


# ---------------------------------------------------------------------------
# 画像をそろえる
# ---------------------------------------------------------------------------


def _open(data: bytes) -> Image.Image:
    return Image.open(io.BytesIO(data))


def test_normalize_turns_png_with_alpha_into_jpeg() -> None:
    out = _open(normalize_image(_image("PNG")))
    assert out.format == "JPEG"
    assert out.mode == "RGB"
    assert out.size == (40, 20)


def test_normalize_applies_exif_orientation_and_drops_metadata() -> None:
    exif = Image.Exif()
    exif[0x0112] = 6  # 右に90度回して見る写真（スマートフォンの縦の写真によくある）
    out = _open(normalize_image(_image("JPEG", exif=exif.tobytes())))
    assert out.size == (20, 40)
    assert not out.getexif()


def test_normalize_shrinks_large_images() -> None:
    out = _open(normalize_image(_image("JPEG", size=(4000, 3000))))
    assert max(out.size) == MAX_EDGE
    assert out.size == (MAX_EDGE, 1176)


def test_normalize_shrinks_then_rotates_large_portrait_photos() -> None:
    exif = Image.Exif()
    exif[0x0112] = 6
    out = _open(normalize_image(_image("JPEG", size=(4000, 3000), exif=exif.tobytes())))
    assert out.size == (1176, MAX_EDGE)
    assert not out.getexif()


def test_normalize_reads_heic() -> None:
    out = _open(normalize_image(_image("HEIF", size=(64, 32))))
    assert out.format == "JPEG"
    assert out.size == (64, 32)


def test_normalize_rejects_broken_images() -> None:
    with pytest.raises(ImageUnreadable):
        normalize_image(b"not an image")


def test_normalize_rejects_images_with_too_many_pixels(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(images, "MAX_PIXELS", 40 * 20 - 1)
    with pytest.raises(ImageUnreadable, match="too many pixels"):
        normalize_image(_image("PNG"))


# ---------------------------------------------------------------------------
# 生年月日（和暦を西暦に直す）
# ---------------------------------------------------------------------------


def _output(**fields: Any) -> DocumentOutput:
    base: dict[str, Any] = {
        "is_identity_document": True,
        "document_name": "運転免許証",
        "issuer": "東京都公安委員会",
        "birth_era": "heisei",
        "birth_year": 7,
        "birth_month": 4,
        "birth_day": 2,
    }
    return DocumentOutput(**{**base, **fields})


@pytest.mark.parametrize(
    ("era", "year", "expected"),
    [
        ("seireki", 1995, date(1995, 4, 2)),
        ("heisei", 7, date(1995, 4, 2)),
        ("heisei", 1, date(1989, 4, 2)),  # 元年は1
        ("showa", 64, date(1989, 4, 2)),  # 昭和の最後の年（実在しない日付でも、暦の上では作れる）
        ("showa", 60, date(1985, 4, 2)),
        ("reiwa", 2, date(2020, 4, 2)),
        ("taisho", 15, date(1926, 4, 2)),
    ],
)
def test_birth_date_converts_eras(era: str, year: int, expected: date) -> None:
    assert birth_date_of(_output(birth_era=era, birth_year=year), TODAY) == expected


@pytest.mark.parametrize(
    "fields",
    [
        {"birth_era": "unknown"},
        {"birth_year": 0},
        {"birth_era": "heisei", "birth_year": 32},  # 平成は31年まで
        {"birth_era": "showa", "birth_year": 65},
        {"birth_era": "seireki", "birth_year": 1899},
        {"birth_era": "seireki", "birth_year": 2027},
        {"birth_month": 2, "birth_day": 30},
        {"birth_month": 0},
        {"birth_era": "reiwa", "birth_year": 8, "birth_month": 12, "birth_day": 4},  # 明日
    ],
)
def test_birth_date_rejects_impossible_dates(fields: dict[str, Any]) -> None:
    assert birth_date_of(_output(**fields), TODAY) is None


# ---------------------------------------------------------------------------
# 判定
# ---------------------------------------------------------------------------

DOCUMENT = DocumentReading(
    is_identity_document=True,
    document_name="運転免許証",
    issuer="東京都公安委員会",
    birth_date=BORN,
)
ONE_FACE = SelfieFaces(count=1, covered=False, looks_young=False)
MATCH = FaceComparison(document_face_found=True, similarity=99.1)
PEACE = PoseReading(pose="peace", photo_of_photo=False)


def _decide(**overrides: Any) -> dc.CheckResult:
    args: dict[str, Any] = {
        "today": TODAY,
        "declared_birth_date": BORN,
        "document": DOCUMENT,
        "expected_pose": "peace",
        "pose": PEACE,
        "selfie": ONE_FACE,
        "comparison": MATCH,
        "face_threshold": 95.0,
    }
    return dc.decide(**{**args, **overrides})


def test_decide_passes_when_all_three_checks_hold() -> None:
    result = _decide()
    assert result.outcome == "pass"
    assert result.reasons == []
    assert result.document_birth_date == BORN
    assert result.face_similarity == 99.1
    assert result.detected_pose == "peace"


@pytest.mark.parametrize(
    ("overrides", "reason"),
    [
        ({"document": replace(DOCUMENT, is_identity_document=False)}, "not_identity_document"),
        ({"document": replace(DOCUMENT, document_name=None)}, "document_name_unreadable"),
        ({"document": replace(DOCUMENT, issuer=None)}, "issuer_unreadable"),
        ({"document": replace(DOCUMENT, birth_date=None)}, "birth_date_unreadable"),
        ({"declared_birth_date": date(1995, 4, 3)}, "birth_date_mismatch"),
        ({"declared_birth_date": None}, "birth_date_mismatch"),
        ({"selfie": None, "pose": None, "comparison": None}, "no_selfie"),
        ({"selfie": SelfieFaces(0, False, False), "comparison": None}, "selfie_no_face"),
        ({"selfie": SelfieFaces(2, False, False), "comparison": None}, "selfie_multiple_faces"),
        ({"selfie": SelfieFaces(1, True, False)}, "selfie_face_covered"),
        ({"selfie": SelfieFaces(1, False, True)}, "selfie_looks_young"),
        ({"comparison": FaceComparison(False, None)}, "document_no_face"),
        ({"comparison": FaceComparison(True, 94.99)}, "face_mismatch"),
        ({"pose": PoseReading("thumbs_up", False)}, "pose_mismatch"),
        ({"expected_pose": None}, "pose_mismatch"),
        ({"pose": PoseReading("unclear", False)}, "pose_unclear"),
        ({"pose": PoseReading("none", False)}, "pose_unclear"),
        ({"pose": PoseReading("peace", True)}, "selfie_photo_of_photo"),
        ({"pose": None, "extra_reasons": ["reader_refused"]}, "reader_refused"),
    ],
)
def test_decide_sends_doubtful_cases_to_review(overrides: dict[str, Any], reason: str) -> None:
    result = _decide(**overrides)
    assert result.outcome == "review"
    assert result.reasons == [reason]


def test_decide_counts_age_like_the_shared_calculate_age() -> None:
    # 18歳の誕生日の当日は18歳、前日は17歳（packages/shared の calculateAge と同じ）
    born = date(2008, 12, 3)
    assert (
        _decide(document=replace(DOCUMENT, birth_date=born), declared_birth_date=born).reasons == []
    )
    younger = date(2008, 12, 4)
    result = _decide(document=replace(DOCUMENT, birth_date=younger), declared_birth_date=younger)
    assert result.reasons == ["under_age"]


def test_reason_lists_do_not_overlap() -> None:
    assert not set(dc.REVIEW_REASONS) & set(dc.ERROR_REASONS)


# ---------------------------------------------------------------------------
# 読み取り（Claude）
# ---------------------------------------------------------------------------


class FakeMessages:
    def __init__(self, responses: list[Any]) -> None:
        self.responses = responses
        self.calls: list[dict[str, Any]] = []

    def parse(self, **kwargs: Any) -> Any:
        self.calls.append(kwargs)
        return self.responses.pop(0)


def _reader(*responses: Any) -> tuple[BedrockReader, FakeMessages]:
    messages = FakeMessages(list(responses))
    return BedrockReader(SimpleNamespace(messages=messages), "test-model"), messages


def _parsed(output: Any, stop_reason: str = "end_turn") -> Any:
    return SimpleNamespace(parsed_output=output, stop_reason=stop_reason)


def test_reader_reads_the_three_document_items() -> None:
    reader, messages = _reader(_parsed(_output(document_name="  運転\n免許証 ")))
    reading = reader.read_document(b"jpeg", TODAY)
    assert reading == DocumentReading(True, "運転 免許証", "東京都公安委員会", BORN)
    call = messages.calls[0]
    assert call["model"] == "test-model"
    assert call["output_format"] is DocumentOutput
    assert call["thinking"] == {"type": "disabled"}
    image, question = call["messages"][0]["content"]
    assert image["source"] == {"type": "base64", "media_type": "image/jpeg", "data": "anBlZw=="}
    assert question["type"] == "text"


def test_reader_treats_blank_items_as_unreadable() -> None:
    reader, _ = _reader(_parsed(_output(document_name=" ", issuer="", birth_era="unknown")))
    assert reader.read_document(b"jpeg", TODAY) == DocumentReading(True, None, None, None)


def test_reader_reads_the_pose() -> None:
    reader, messages = _reader(_parsed(PoseOutput(pose="index_up", photo_of_photo=True)))
    assert reader.read_pose(b"jpeg") == PoseReading("index_up", True)
    assert messages.calls[0]["output_format"] is PoseOutput


def test_reader_raises_on_refusal_and_on_unparsed_answers() -> None:
    reader, _ = _reader(_parsed(None, "refusal"), _parsed(None, "max_tokens"))
    with pytest.raises(ReaderRefused):
        reader.read_pose(b"jpeg")
    with pytest.raises(ReaderFailed):
        reader.read_pose(b"jpeg")


# ---------------------------------------------------------------------------
# 顔（Rekognition）
# ---------------------------------------------------------------------------


class FakeRekognition:
    def __init__(self, faces: list[dict[str, Any]] | None = None, compare: Any = None) -> None:
        self.faces = faces or []
        self.compare = compare
        self.calls: list[tuple[str, dict[str, Any]]] = []

    def detect_faces(self, **kwargs: Any) -> dict[str, Any]:
        self.calls.append(("detect_faces", kwargs))
        return {"FaceDetails": self.faces}

    def compare_faces(self, **kwargs: Any) -> dict[str, Any]:
        self.calls.append(("compare_faces", kwargs))
        if isinstance(self.compare, Exception):
            raise self.compare
        return self.compare


def _face(confidence: float = 99.9, **extra: Any) -> dict[str, Any]:
    return {"Confidence": confidence, "AgeRange": {"Low": 25, "High": 33}, **extra}


def test_selfie_faces_counts_only_clear_faces() -> None:
    client = FakeRekognition([_face(), _face(confidence=60.0)])
    assert RekognitionFaces(client).selfie_faces(b"jpeg") == SelfieFaces(1, False, False)
    _, kwargs = client.calls[0]
    assert kwargs["Image"] == {"Bytes": b"jpeg"}
    assert set(kwargs["Attributes"]) == {"AGE_RANGE", "SUNGLASSES", "FACE_OCCLUDED"}
    assert RekognitionFaces(FakeRekognition([_face(), _face()])).selfie_faces(b"x").count == 2
    assert RekognitionFaces(FakeRekognition([])).selfie_faces(b"x").count == 0


def test_selfie_faces_flags_covered_and_young_faces() -> None:
    covered = _face(Sunglasses={"Value": True, "Confidence": 95.0})
    assert RekognitionFaces(FakeRekognition([covered])).selfie_faces(b"x").covered
    unsure = _face(FaceOccluded={"Value": True, "Confidence": 55.0})
    assert not RekognitionFaces(FakeRekognition([unsure])).selfie_faces(b"x").covered
    young = _face(AgeRange={"Low": 13, "High": 17})
    assert RekognitionFaces(FakeRekognition([young])).selfie_faces(b"x").looks_young


def test_compare_keeps_the_best_similarity() -> None:
    client = FakeRekognition(
        compare={
            "FaceMatches": [{"Similarity": 80.0}, {"Similarity": 99.987}],
            "UnmatchedFaces": [],
        }
    )
    assert RekognitionFaces(client).compare(b"s", b"d") == FaceComparison(True, 99.99)
    _, kwargs = client.calls[0]
    assert kwargs["SourceImage"] == {"Bytes": b"s"}
    assert kwargs["TargetImage"] == {"Bytes": b"d"}
    assert kwargs["SimilarityThreshold"] == 0


def test_compare_reports_documents_without_faces() -> None:
    no_face = ClientError(
        {"Error": {"Code": "InvalidParameterException", "Message": "no face"}}, "CompareFaces"
    )
    assert RekognitionFaces(FakeRekognition(compare=no_face)).compare(b"s", b"d") == (
        FaceComparison(False, None)
    )
    empty = {"FaceMatches": [], "UnmatchedFaces": []}
    assert RekognitionFaces(FakeRekognition(compare=empty)).compare(b"s", b"d") == (
        FaceComparison(False, None)
    )
    throttled = ClientError({"Error": {"Code": "ThrottlingException"}}, "CompareFaces")
    with pytest.raises(ClientError):
        RekognitionFaces(FakeRekognition(compare=throttled)).compare(b"s", b"d")


# ---------------------------------------------------------------------------
# ジョブの流れ
# ---------------------------------------------------------------------------


def _due(n: int, **overrides: Any) -> job.DueCheck:
    base: dict[str, Any] = {
        "verification_id": f"v{n}",
        "document_type": "drivers_license",
        "storage_path": f"user/doc{n}.jpg",
        "selfie_path": f"user/selfie{n}.heic",
        "selfie_pose": "peace",
        "declared_birth_date": BORN,
    }
    return job.DueCheck(**{**base, **overrides})


class FakeStore:
    def __init__(self, items: list[job.DueCheck], images: dict[str, bytes]) -> None:
        self.items = items
        self.images = images
        self.recorded: list[tuple[str, dc.CheckResult, float, str]] = []
        self.accept = True

    def due(self, limit: int, max_attempts: int) -> list[job.DueCheck]:
        self.asked = (limit, max_attempts)
        return self.items[:limit]

    def download(self, path: str) -> bytes | None:
        return self.images.get(path)

    def record(
        self, verification_id: str, result: dc.CheckResult, face_threshold: float, model: str
    ) -> bool:
        self.recorded.append((verification_id, result, face_threshold, model))
        return self.accept


class FakeReader:
    model = "test-model"

    def __init__(self, document: Any = DOCUMENT, pose: Any = PEACE) -> None:
        self.document = document
        self.pose = pose

    def read_document(self, image: bytes, today: date) -> DocumentReading:
        assert _open(image).format == "JPEG"
        assert today == TODAY
        if isinstance(self.document, Exception):
            raise self.document
        return self.document

    def read_pose(self, image: bytes) -> PoseReading:
        if isinstance(self.pose, Exception):
            raise self.pose
        return self.pose


class FakeFaces:
    def __init__(self, selfie: Any = ONE_FACE, comparison: Any = MATCH) -> None:
        self.selfie = selfie
        self.comparison = comparison
        self.compared = 0

    def selfie_faces(self, image: bytes) -> SelfieFaces:
        if isinstance(self.selfie, Exception):
            raise self.selfie
        return self.selfie

    def compare(self, selfie: bytes, document: bytes) -> FaceComparison:
        self.compared += 1
        return self.comparison


def _images(*items: job.DueCheck) -> dict[str, bytes]:
    images: dict[str, bytes] = {}
    for item in items:
        images[item.storage_path] = _image("JPEG")
        if item.selfie_path:
            images[item.selfie_path] = _image("HEIF")
    return images


def _run(
    store: FakeStore, reader: Any = None, faces: Any = None, failure_limit: int = 3
) -> job.AgeCheckReport:
    return job.run_age_checks(
        store,
        reader or FakeReader(),
        faces or FakeFaces(),
        face_threshold=95.0,
        batch_size=20,
        max_attempts=3,
        failure_limit=failure_limit,
        today=lambda: TODAY,
    )


def test_run_records_passes_and_reviews() -> None:
    items = [_due(1), _due(2, selfie_pose="thumbs_up"), _due(3, selfie_path=None)]
    store = FakeStore(items, _images(*items))
    report = _run(store)
    assert (report.due, report.passed, report.review, report.errors) == (3, 1, 2, 0)
    assert report.ok
    assert store.asked == (20, 3)
    outcomes = {vid: (r.outcome, r.reasons) for vid, r, _, _ in store.recorded}
    assert outcomes == {
        "v1": ("pass", []),
        "v2": ("review", ["pose_mismatch"]),
        "v3": ("review", ["no_selfie"]),
    }
    assert {(threshold, model) for _, _, threshold, model in store.recorded} == {
        (95.0, "test-model")
    }


def test_run_skips_comparison_when_the_selfie_has_no_single_face() -> None:
    item = _due(1)
    faces = FakeFaces(selfie=SelfieFaces(2, False, False))
    store = FakeStore([item], _images(item))
    _run(store, faces=faces)
    assert faces.compared == 0
    assert store.recorded[0][1].reasons == ["selfie_multiple_faces"]


def test_run_handles_missing_and_broken_images() -> None:
    missing, broken = _due(1), _due(2)
    images = _images(broken)
    images[broken.storage_path] = b"broken"
    store = FakeStore([missing, broken], images)
    report = _run(store)
    assert (report.errors, report.review) == (1, 1)
    assert [(r.outcome, r.reasons) for _, r, _, _ in store.recorded] == [
        ("error", ["image_missing"]),
        ("review", ["image_unreadable"]),
    ]


def test_run_sends_refusals_to_review() -> None:
    first, second = _due(1), _due(2)
    store = FakeStore([first], _images(first))
    _run(store, reader=FakeReader(document=ReaderRefused("no")))
    assert store.recorded[0][1].reasons == ["reader_refused"]

    store = FakeStore([second], _images(second))
    _run(store, reader=FakeReader(pose=ReaderRefused("no")))
    result = store.recorded[0][1]
    assert (result.outcome, result.reasons) == ("review", ["reader_refused"])
    assert result.face_similarity == 99.1  # 書類と顔の結果は残す


def test_run_records_service_errors_and_stops_when_they_continue(
    caplog: pytest.LogCaptureFixture,
) -> None:
    items = [_due(n) for n in range(1, 6)]
    store = FakeStore(items, _images(*items))
    report = _run(store, faces=FakeFaces(selfie=RuntimeError("secret/path/user.jpg")))
    assert report.stopped
    assert not report.ok
    assert report.errors == 3
    assert [r.reasons for _, r, _, _ in store.recorded] == [["service_error"]] * 3
    # 例外の中身（パスなど）はログに出さない
    assert "secret/path" not in caplog.text
    assert "RuntimeError" in caplog.text


def test_run_resets_the_failure_count_after_a_success() -> None:
    items = [_due(1), _due(2), _due(3, selfie_path=None), _due(4)]
    store = FakeStore(items, _images(*items))
    faces = FakeFaces(selfie=RuntimeError("down"))
    report = _run(store, faces=faces, failure_limit=2)
    # 1件目が失敗 → 2件目も失敗で止まる
    assert report.stopped
    assert len(store.recorded) == 2

    store = FakeStore([items[0], items[2], items[1]], _images(*items))
    report = _run(store, faces=faces, failure_limit=2)
    # 失敗 → 自撮りのない申請（顔を見ないので成功）→ 失敗：続いていないので止めない
    assert not report.stopped
    assert len(store.recorded) == 3


def test_run_counts_checks_that_were_already_reviewed() -> None:
    item = _due(1)
    store = FakeStore([item], _images(item))
    store.accept = False
    report = _run(store)
    assert (report.passed, report.skipped) == (0, 1)


# ---------------------------------------------------------------------------
# Supabase（Data API と Storage）
# ---------------------------------------------------------------------------


class FakeSupabase:
    def __init__(self) -> None:
        self.requests: list[httpx.Request] = []
        self.record_answer: Any = True

    def handle(self, request: httpx.Request) -> httpx.Response:
        self.requests.append(request)
        assert request.headers["apikey"] == "secret"
        path = request.url.raw_path.decode()  # 画像のパスはエスケープして送る
        if path == "/rest/v1/rpc/age_checks_due":
            return httpx.Response(
                200,
                json=[
                    {
                        "verification_id": "v1",
                        "user_id": "u1",
                        "document_type": "passport",
                        "storage_path": "u1/doc.jpg",
                        "selfie_path": None,
                        "selfie_pose": None,
                        "declared_birth_date": "1995-04-02",
                    }
                ],
            )
        if path == "/rest/v1/rpc/record_age_verification_check":
            return httpx.Response(200, json=self.record_answer)
        if path == "/storage/v1/object/id-documents/u1/doc%201.jpg":
            return httpx.Response(200, content=b"image")
        if path == "/storage/v1/object/id-documents/u1/gone.jpg":
            return httpx.Response(
                400, json={"statusCode": "404", "error": "not_found", "message": "Object not found"}
            )
        return httpx.Response(500, text="boom u1/secret.jpg")


def _store(fake: FakeSupabase) -> job.SupabaseCheckStore:
    return job.SupabaseCheckStore(
        "http://supabase.test/", "secret", transport=httpx.MockTransport(fake.handle)
    )


def test_store_lists_due_checks() -> None:
    fake = FakeSupabase()
    items = _store(fake).due(5, 3)
    assert items == [job.DueCheck("v1", "passport", "u1/doc.jpg", None, None, BORN)]
    assert json.loads(fake.requests[0].content) == {"p_limit": 5, "p_max_attempts": 3}


def test_store_downloads_images_and_reports_missing_ones() -> None:
    fake = FakeSupabase()
    store = _store(fake)
    assert store.download("u1/doc 1.jpg") == b"image"
    assert store.download("u1/gone.jpg") is None
    with pytest.raises(job.StoreError) as error:
        store.download("u1/secret.jpg")
    assert "secret" not in str(error.value)


def test_store_records_results() -> None:
    fake = FakeSupabase()
    store = _store(fake)
    result = dc.CheckResult(
        outcome="review",
        reasons=["face_mismatch"],
        document_birth_date=BORN,
        document_name="旅券",
        document_issuer="日本国外務大臣",
        face_similarity=80.5,
        detected_pose="peace",
    )
    assert store.record("v1", result, 95.0, "test-model") is True
    body = json.loads(fake.requests[-1].content)
    assert body == {
        "p_verification_id": "v1",
        "p_outcome": "review",
        "p_reasons": ["face_mismatch"],
        "p_document_birth_date": "1995-04-02",
        "p_document_name": "旅券",
        "p_document_issuer": "日本国外務大臣",
        "p_face_similarity": 80.5,
        "p_face_threshold": 95.0,
        "p_detected_pose": "peace",
        "p_model": "test-model",
    }
    fake.record_answer = False
    assert store.record("v1", dc.error_result("service_error"), 95.0, "m") is False


def test_main_does_nothing_while_disabled(capsys: pytest.CaptureFixture[str]) -> None:
    job.main(Settings(age_check_enabled=False))
    report = json.loads(capsys.readouterr().out)
    assert report["enabled"] is False
    assert report["due"] == 0
