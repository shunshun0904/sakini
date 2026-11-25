"""毎晩のバックアップと写しからの復旧（設計判断 88）：写すもの・写さないもの・戻すときの確かめ。"""

from __future__ import annotations

import gzip
import json
import re
from collections.abc import Iterator, Mapping, Sequence
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

import pytest

from sakini_worker import backup as bk
from sakini_worker.config import Settings

DB_URL = "postgresql://postgres.abcdefghij:p%40ss%3Aword@aws-0-ap-northeast-1.pooler.supabase.com:5432/postgres"
NOW = datetime(2026, 11, 30, 19, 30, tzinfo=UTC)  # 日本時間では 2026-12-01 4:30
MIGRATIONS = ["20261123131758", "20261124220000"]

DATA_DUMP = [
    b"--\n",
    b"-- PostgreSQL database dump\n",
    b"SET statement_timeout = 0;\n",
    b'COPY "auth"."users" ("id", "email") FROM stdin;\n',
    b"u1\ta@example.com\n",
    b"u2\tb@example.com\n",
    b"\\.\n",
    b'COPY "public"."profiles" ("user_id", "display_name") FROM stdin;\n',
    b"u1\t\\N\n",
    b"u2\tharu\n",
    b"\\.\n",
    b'COPY "public"."photos" ("id", "storage_path") FROM stdin;\n',
    b"\\.\n",
    b'SELECT pg_catalog.setval(\'"public"."items_id_seq"\', 3, true);\n',
]
TABLES = {"auth.users": 2, "public.profiles": 2, "public.photos": 0}


def settings(tmp_path: Path, **overrides: Any) -> Settings:
    values: dict[str, Any] = {
        "database_url": DB_URL,
        "backup_target": f"file://{tmp_path / 'backups'}",
        "supabase_secret_key": "sb_secret_test",
    }
    values.update(overrides)
    return Settings(**values)


class FakeRunner(bk.CommandRunner):
    """pg_dump と psql の代わり。戻した後は、行数の問い合わせに写しの行数を返す。"""

    def __init__(
        self,
        migrations: Sequence[str] = MIGRATIONS,
        existing_users: int = 0,
        restored_counts: Mapping[str, int] | None = None,
    ) -> None:
        self.migrations = list(migrations)
        self.existing_users = existing_users
        self.restored_counts = dict(TABLES if restored_counts is None else restored_counts)
        self.commands: list[list[str]] = []
        self.envs: list[dict[str, str]] = []
        self.applied: list[bytes] = []

    def lines(self, command: Sequence[str], env: Mapping[str, str]) -> Iterator[bytes]:
        self.commands.append(list(command))
        self.envs.append(dict(env))
        if "--data-only" in command:
            yield from DATA_DUMP
        elif "--schema-only" in command:
            yield b'CREATE TABLE "public"."profiles" ();\n'
        else:
            yield from self._query(command[command.index("-c") + 1])

    def _query(self, sql: str) -> Iterator[bytes]:
        if sql == bk.MIGRATIONS_SQL:
            yield from (f"{version}\n".encode() for version in self.migrations)
        elif sql == bk.PENDING_SQL:
            yield b"2|1\n"
        else:
            for table in re.findall(r"select '([^']+)', count", sql):
                if self.applied:
                    count = self.restored_counts.get(table, 0)
                else:
                    count = self.existing_users if table in ("auth.users", "public.profiles") else 0
                yield f"{table}|{count}\n".encode()

    def run_with_input(self, command: Sequence[str], env: Mapping[str, str], path: Path) -> None:
        self.commands.append(list(command))
        self.applied.append(path.read_bytes())


class FakePhotoStore:
    def __init__(self, approved: Sequence[str], broken: Sequence[str] = ()) -> None:
        self.approved = list(approved)
        self.broken = set(broken)
        self.uploaded: dict[str, bytes] = {}

    def approved_photo_paths(self) -> list[str]:
        return list(self.approved)

    def download_photo(self, path: str) -> bytes:
        if path in self.broken:
            raise bk.BackupError("写真の取り出しに失敗した：500")
        return b"jpeg:" + path.encode()

    def upload_photo(self, path: str, data: bytes) -> None:
        self.uploaded[path] = data


def destination(tmp_path: Path) -> bk.LocalDestination:
    root = tmp_path / "backups"
    root.mkdir(exist_ok=True)
    return bk.LocalDestination(root)


# ---------------------------------------------------------------------- 接続とコマンド


def test_libpq_env_keeps_the_password_out_of_the_command() -> None:
    env = bk.libpq_env(DB_URL)
    assert env == {
        "PGHOST": "aws-0-ap-northeast-1.pooler.supabase.com",
        "PGPORT": "5432",
        "PGUSER": "postgres.abcdefghij",
        "PGPASSWORD": "p@ss:word",
        "PGDATABASE": "postgres",
        "PGSSLMODE": "require",  # 外の DB へは暗号化してつなぐ
    }
    tools = bk.Tools(["pg_dump"], ["psql"])
    for command in (tools.data_dump(), tools.schema_dump(), tools.query("select 1")):
        assert not any("p@ss" in part or "pooler" in part for part in command)


def test_libpq_env_for_local_and_explicit_sslmode() -> None:
    assert "PGSSLMODE" not in bk.libpq_env(
        "postgresql://postgres:postgres@127.0.0.1:54322/postgres"
    )
    env = bk.libpq_env("postgres://u:p@db.example.com/app?sslmode=verify-full")
    assert env["PGSSLMODE"] == "verify-full"
    assert env["PGDATABASE"] == "app"
    with pytest.raises(bk.BackupError):
        bk.libpq_env("mysql://u:p@db.example.com/app")
    with pytest.raises(bk.BackupError):
        bk.libpq_env("")


def test_data_dump_copies_public_and_only_users_and_identities_from_auth() -> None:
    tools = bk.Tools.from_settings(
        Settings(backup_pg_dump="docker exec -i db pg_dump", backup_psql="psql")
    )
    command = tools.data_dump()
    assert command[:4] == ["docker", "exec", "-i", "db"]
    tables = [command[i + 1] for i, part in enumerate(command) if part == "--table"]
    # auth のほかの表（セッション・使い捨てのコード・二要素認証の鍵・ログインの記録）と
    # storage は写さない
    assert tables == ["public.*", "auth.users", "auth.identities"]
    assert "--data-only" in command
    assert tools.schema_dump()[-2:] == ["--schema", "public"]


def test_row_counter_counts_each_copy_block() -> None:
    counter = bk.RowCounter()
    for line in DATA_DUMP:
        counter.feed(line)
    assert counter.tables == TABLES


# ---------------------------------------------------------------------- 写す


def test_run_backup_writes_data_schema_manifest_and_photos(tmp_path: Path) -> None:
    dest = destination(tmp_path)
    dest.put_bytes("photos/old/gone.jpg", b"old", "image/jpeg")
    dest.put_bytes("photos/u1/kept.jpg", b"kept", "image/jpeg")
    store = FakePhotoStore(["u1/kept.jpg", "u2/new.png"])
    runner = FakeRunner()

    report = bk.run_backup(settings(tmp_path), dest, store, runner=runner, now=NOW)

    assert report.date == "2026-12-01"  # 日付は日本時間
    assert report.ok
    assert (report.tables, report.rows) == (3, 4)
    assert report.latest_migration == "20261124220000"
    data = gzip.decompress(dest.get_bytes("db/2026-12-01/data.sql.gz"))
    assert data.startswith(bk.REPLICA_ROLE)  # トリガーと外部キーの確かめを止めて流す
    assert b'COPY "public"."profiles"' in data
    assert gzip.decompress(dest.get_bytes("db/2026-12-01/schema.sql.gz")).startswith(b"CREATE")
    manifest = json.loads(dest.get_bytes("db/2026-12-01/manifest.json"))
    assert manifest["tables"] == dict(sorted(TABLES.items()))
    assert manifest["migrations"] == MIGRATIONS
    assert manifest["photos"] == 2
    sha = manifest["files"]["data.sql.gz"]["sha256"]
    assert sha == bk.sha256_of(dest.root / "db/2026-12-01/data.sql.gz")
    # 承認済みの写真だけを写し、承認済みでなくなった写真は写しから消す
    assert dest.keys("photos/") == {"photos/u1/kept.jpg", "photos/u2/new.png"}
    assert dest.get_bytes("photos/u2/new.png") == b"jpeg:u2/new.png"
    assert dest.get_bytes("photos/u1/kept.jpg") == b"kept"  # 写し済みのものは取り直さない
    assert (report.photos.uploaded, report.photos.deleted) == (1, 1)
    # パスワードはコマンドではなく環境変数で渡す
    assert all(env["PGPASSWORD"] == "p@ss:word" for env in runner.envs)


def test_photo_backup_keeps_going_when_one_photo_fails(tmp_path: Path) -> None:
    dest = destination(tmp_path)
    store = FakePhotoStore(["u1/a.jpg", "u1/b.jpg"], broken=["u1/a.jpg"])
    report = bk.sync_photos(store, dest)
    assert (report.uploaded, report.failed) == (1, 1)
    assert dest.keys("photos/") == {"photos/u1/b.jpg"}


def test_photo_backup_refuses_to_delete_too_many_at_once(tmp_path: Path) -> None:
    dest = destination(tmp_path)
    for i in range(40):
        dest.put_bytes(f"photos/u{i}/p.jpg", b"x", "image/jpeg")
    # DB の読み違いなどで、承認済みの写真が急に減って見えたとき
    store = FakePhotoStore([f"u{i}/p.jpg" for i in range(10)])
    report = bk.sync_photos(store, dest)
    assert report.deletion_blocked
    assert report.deleted == 0
    assert len(dest.keys("photos/")) == 40


def test_backup_report_is_not_ok_when_photos_failed_or_deletion_was_blocked() -> None:
    assert bk.BackupReport(date="d").ok
    assert not bk.BackupReport(date="d", photos=bk.PhotoReport(failed=1)).ok
    assert not bk.BackupReport(date="d", photos=bk.PhotoReport(deletion_blocked=True)).ok


def test_backup_fails_when_the_dump_has_no_tables(tmp_path: Path) -> None:
    class EmptyDump(FakeRunner):
        def lines(self, command: Sequence[str], env: Mapping[str, str]) -> Iterator[bytes]:
            yield b"-- nothing\n"

    with pytest.raises(bk.BackupError):
        bk.run_backup(
            settings(tmp_path), destination(tmp_path), FakePhotoStore([]), EmptyDump(), now=NOW
        )


def test_backup_refuses_an_empty_source_when_earlier_copies_had_users(tmp_path: Path) -> None:
    dest = destination(tmp_path)
    earlier = datetime(2026, 11, 29, 19, 0, tzinfo=UTC)
    bk.run_backup(settings(tmp_path), dest, FakePhotoStore([]), runner=FakeRunner(), now=earlier)

    class NewProject(FakeRunner):
        def lines(self, command: Sequence[str], env: Mapping[str, str]) -> Iterator[bytes]:
            if "--data-only" in command:
                yield from [b'COPY "auth"."users" ("id") FROM stdin;\n', b"\\.\n"]
            else:
                yield from super().lines(command, env)

    # 復旧の途中の空のプロジェクトを写して、写しを上書きしない
    with pytest.raises(bk.BackupError, match="利用者がいない"):
        bk.run_backup(settings(tmp_path), dest, FakePhotoStore([]), runner=NewProject(), now=NOW)
    assert dest.keys("db/2026-12-01/") == set()


# ---------------------------------------------------------------------- 戻す


def backed_up(
    tmp_path: Path, photos: Sequence[str] = ("u1/a.jpg", "u2/b.jpg")
) -> bk.LocalDestination:
    dest = destination(tmp_path)
    bk.run_backup(settings(tmp_path), dest, FakePhotoStore(photos), runner=FakeRunner(), now=NOW)
    return dest


def test_restore_loads_the_data_after_emptying_the_seeded_rows(tmp_path: Path) -> None:
    dest = backed_up(tmp_path)
    runner = FakeRunner()
    # 戻した DB の承認済みの写真。u3 は写しにない（写したあとに承認された）
    store = FakePhotoStore(["u1/a.jpg", "u2/b.jpg", "u3/c.jpg"])

    report = bk.run_restore(settings(tmp_path), dest, store, "2026-12-01", runner=runner)

    assert report.ok
    assert (report.tables, report.rows) == (3, 4)
    (sql,) = runner.applied
    assert sql.startswith(bk.REPLICA_ROLE)
    truncate = next(line for line in sql.splitlines() if line.startswith(b"TRUNCATE"))
    # マイグレーションが入れた初期の行（public）だけを空にする。auth は新しいプロジェクトでは空
    assert truncate == (
        b'TRUNCATE TABLE "public"."photos", "public"."profiles" RESTART IDENTITY CASCADE;'
    )
    assert b'COPY "auth"."users"' in sql
    apply = next(c for c in runner.commands if "--single-transaction" in c)
    assert apply[-2:] == ["-f", "-"]
    assert store.uploaded == {"u1/a.jpg": b"jpeg:u1/a.jpg", "u2/b.jpg": b"jpeg:u2/b.jpg"}
    assert report.photos_missing == 1
    # 書類の画像と審査前の写真は写さないので、出し直しをお願いする数を出す
    assert (report.pending_age_verifications, report.pending_photos) == (2, 1)


def test_restoring_photos_again_uploads_only_what_the_restored_db_approves(tmp_path: Path) -> None:
    dest = backed_up(tmp_path)
    store = FakePhotoStore(["u2/b.jpg"])
    report = bk.RestoreReport(date="2026-12-01")
    bk.restore_photos(dest, store, report)
    assert store.uploaded == {"u2/b.jpg": b"jpeg:u2/b.jpg"}
    assert (report.photos_uploaded, report.photos_missing) == (1, 0)


def test_restore_arguments() -> None:
    args = bk._parse_args(["restore", "--date", "2026-12-01", "--photos-only"])
    assert (args.command, args.date, args.photos_only, args.skip_photos) == (
        "restore",
        "2026-12-01",
        True,
        False,
    )
    with pytest.raises(SystemExit):
        bk._parse_args(["restore", "--date", "2026-12-01", "--photos-only", "--skip-photos"])


def test_restore_refuses_a_target_that_already_has_users(tmp_path: Path) -> None:
    dest = backed_up(tmp_path)
    runner = FakeRunner(existing_users=3)
    with pytest.raises(bk.BackupError, match="新しいプロジェクトにだけ戻せる"):
        bk.run_restore(settings(tmp_path), dest, None, "2026-12-01", runner=runner)
    assert runner.applied == []  # 本番を空にして上書きしない


def test_restore_refuses_when_the_migrations_differ(tmp_path: Path) -> None:
    dest = backed_up(tmp_path)
    runner = FakeRunner(migrations=MIGRATIONS[:1])
    with pytest.raises(bk.BackupError, match="20261124220000"):
        bk.run_restore(settings(tmp_path), dest, None, "2026-12-01", runner=runner)
    assert runner.applied == []


def test_restore_refuses_a_corrupted_dump(tmp_path: Path) -> None:
    dest = backed_up(tmp_path)
    dest.put_bytes("db/2026-12-01/data.sql.gz", gzip.compress(b"changed"), "application/gzip")
    runner = FakeRunner()
    with pytest.raises(bk.BackupError, match="SHA-256"):
        bk.run_restore(settings(tmp_path), dest, None, "2026-12-01", runner=runner)
    assert runner.applied == []


def test_restore_reports_tables_whose_row_counts_differ(tmp_path: Path) -> None:
    dest = backed_up(tmp_path)
    runner = FakeRunner(restored_counts={**TABLES, "public.profiles": 1})
    report = bk.run_restore(settings(tmp_path), dest, None, "2026-12-01", runner=runner)
    assert report.mismatches == {"public.profiles": [2, 1]}
    assert not report.ok


# ---------------------------------------------------------------------- 置き場


class FakePaginator:
    def __init__(self, pages: list[dict[str, Any]]) -> None:
        self.pages = pages
        self.calls: list[dict[str, Any]] = []

    def paginate(self, **kwargs: Any) -> list[dict[str, Any]]:
        self.calls.append(kwargs)
        return self.pages


class FakeS3:
    def __init__(self) -> None:
        self.calls: list[tuple[str, dict[str, Any]]] = []
        self.paginator = FakePaginator(
            [
                {"Contents": [{"Key": "sakini/photos/u1/a.jpg"}]},
                {"Contents": [{"Key": "sakini/photos/u2/b.jpg"}]},
                {},
            ]
        )

    def get_paginator(self, name: str) -> FakePaginator:
        assert name == "list_objects_v2"
        return self.paginator

    def put_object(self, **kwargs: Any) -> None:
        self.calls.append(("put_object", kwargs))

    def upload_file(self, filename: str, bucket: str, key: str, ExtraArgs: dict[str, Any]) -> None:
        self.calls.append(("upload_file", {"Bucket": bucket, "Key": key, **ExtraArgs}))

    def delete_object(self, **kwargs: Any) -> None:
        self.calls.append(("delete_object", kwargs))


def test_s3_destination_uses_the_prefix(tmp_path: Path) -> None:
    client = FakeS3()
    dest = bk.S3Destination(client, "sakini-backups", "sakini/")
    assert dest.keys("photos/") == {"photos/u1/a.jpg", "photos/u2/b.jpg"}
    assert client.paginator.calls == [{"Bucket": "sakini-backups", "Prefix": "sakini/photos/"}]
    file = tmp_path / "data.sql.gz"
    file.write_bytes(b"x")
    dest.put_file("db/2026-12-01/data.sql.gz", file, "application/gzip")
    dest.put_bytes("photos/u1/a.jpg", b"img", "image/jpeg")
    dest.delete("photos/u2/b.jpg")
    assert client.calls == [
        (
            "upload_file",
            {
                "Bucket": "sakini-backups",
                "Key": "sakini/db/2026-12-01/data.sql.gz",
                "ContentType": "application/gzip",
            },
        ),
        (
            "put_object",
            {
                "Bucket": "sakini-backups",
                "Key": "sakini/photos/u1/a.jpg",
                "Body": b"img",
                "ContentType": "image/jpeg",
            },
        ),
        ("delete_object", {"Bucket": "sakini-backups", "Key": "sakini/photos/u2/b.jpg"}),
    ]


def test_open_destination_by_target(tmp_path: Path) -> None:
    s3 = bk.open_destination(Settings(backup_target="s3://sakini-backups/nightly"))
    assert isinstance(s3, bk.S3Destination)
    assert (s3.bucket, s3.prefix) == ("sakini-backups", "nightly/")
    local = bk.open_destination(Settings(backup_target=f"file://{tmp_path}/b"))
    assert isinstance(local, bk.LocalDestination)
    for target in ("s3://", "file://relative", "gs://bucket"):
        with pytest.raises(bk.BackupError):
            bk.open_destination(Settings(backup_target=target))


def test_local_destination_stays_inside_its_folder(tmp_path: Path) -> None:
    dest = destination(tmp_path)
    with pytest.raises(bk.BackupError):
        dest.put_bytes("../outside.txt", b"x", "text/plain")


def test_photo_content_type() -> None:
    assert bk.photo_content_type("u1/a.jpg") == "image/jpeg"
    assert bk.photo_content_type("u1/a.webp") == "image/webp"
    assert bk.photo_content_type("u1/a") == "application/octet-stream"


def test_main_stops_without_the_database_url_or_the_target(tmp_path: Path) -> None:
    with pytest.raises(SystemExit) as stopped:
        bk.main([], settings=Settings(database_url="", backup_target=""))
    assert stopped.value.code == 1
