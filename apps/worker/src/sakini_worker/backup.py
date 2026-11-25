"""バックアップ：毎晩、DB の中身と承認済みの写真を AWS（東京）の S3 に写す（設計判断 88）。

Supabase の毎日のバックアップ（Pro。7日分）とは別に持つ。Supabase のバックアップには写真などの
ファイルが入らず、プロジェクトを消すとバックアップも一緒に消えるため。
EventBridge Scheduler が毎晩 ECS のタスクとして起動する。

  python -m sakini_worker.backup                          # 写す
  python -m sakini_worker.backup restore --date 2026-12-01
      # 写しを、マイグレーションだけを当てた新しいプロジェクトへ戻す（docs/deployment.md の 10.）

写すもの（BACKUP_TARGET の下。s3://バケット か file:///フォルダ）：
  db/<日付>/data.sql.gz     public のすべての表と、auth の users・identities のデータ
  db/<日付>/schema.sql.gz   public の形（参考。戻すときはマイグレーションで作る）
  db/<日付>/manifest.json   表ごとの行数、当たっていたマイグレーション、ファイルの SHA-256
                            （最後に書く。これがあれば、その日の写しはそろっている）
  photos/<パス>             承認済みの写真（位置情報を消した後のもの）。消えた写真は写しからも消す
写さないもの：
  年齢確認の書類と自撮り（審査が終わりしだい消す約束のため）、審査前の写真（位置情報が残っている）、
  ログインのセッション・使い捨てのコード・二要素認証の鍵・ログインの記録（漏れると悪用できるため。
  戻した後は、利用者にはログインを、運営者には認証アプリの登録をやり直してもらう）
残す期間は S3 のライフサイクルで決める（30日。infra/terraform/app/backup.tf）。

Supabase CLI の標準の手順（schema.sql を流す）では auth と storage のスキーマが丸ごと外れ、
auth.users のトリガーと Storage のポリシーが戻らない。そこで戻すときは、新しいプロジェクトに
マイグレーションを当ててから、データだけを流す。
"""

from __future__ import annotations

import argparse
import gzip
import hashlib
import json
import logging
import mimetypes
import os
import re
import shlex
import shutil
import subprocess
import sys
import tempfile
from collections.abc import Iterator, Mapping, Sequence
from dataclasses import asdict, dataclass, field
from datetime import UTC, datetime
from pathlib import Path
from typing import Any, Protocol
from urllib.parse import parse_qs, quote, unquote, urlparse
from zoneinfo import ZoneInfo

import httpx

from sakini_worker.config import Settings, get_settings

logger = logging.getLogger(__name__)

JST = ZoneInfo("Asia/Tokyo")
MANIFEST_VERSION = 1
DB_PREFIX = "db/"
PHOTO_PREFIX = "photos/"
PHOTO_BUCKET = "photos"
DATA_FILE = "data.sql.gz"
SCHEMA_FILE = "schema.sql.gz"
MANIFEST_FILE = "manifest.json"

# データを写す表（pg_dump の --table の形）。public はすべて。auth は利用者とログインの方法だけ
DATA_TABLES = ("public.*", "auth.users", "auth.identities")
MIGRATIONS_SQL = "select version from supabase_migrations.schema_migrations order by version"
# 写真の写しを一度に消してよい数の上限（DB の読み違いなどで写しを大きく消すのを防ぐ）
PHOTO_DELETE_FLOOR = 20
PHOTO_DELETE_RATIO = 0.2
# 戻すデータの先頭に付ける。トリガーと外部キーの確かめを止めて、そのままの形で流す
REPLICA_ROLE = b"SET session_replication_role = replica;\n"
_COPY_LINE = re.compile(rb'^COPY "([^"]+)"\."([^"]+)" ')
_LOCAL_HOSTS = {"127.0.0.1", "localhost", "::1"}
_PAGE = 1000


class BackupError(Exception):
    """バックアップと復旧の失敗（運営が直す必要があるもの）。"""


# ---------------------------------------------------------------------- DB への接続


def libpq_env(database_url: str) -> dict[str, str]:
    """接続先の URL を libpq の環境変数にする（パスワードをコマンドの引数に出さない）。"""
    parsed = urlparse(database_url)
    if parsed.scheme not in ("postgres", "postgresql") or not parsed.hostname:
        raise BackupError(
            "DATABASE_URL を postgresql://ユーザー:パスワード@ホスト:ポート/postgres の形で設定する"
        )
    env = {
        "PGHOST": parsed.hostname,
        "PGPORT": str(parsed.port or 5432),
        "PGUSER": unquote(parsed.username or "postgres"),
        "PGDATABASE": unquote(parsed.path.lstrip("/")) or "postgres",
    }
    if parsed.password is not None:
        env["PGPASSWORD"] = unquote(parsed.password)
    sslmode = parse_qs(parsed.query).get("sslmode", [""])[0]
    if sslmode:
        env["PGSSLMODE"] = sslmode
    elif parsed.hostname not in _LOCAL_HOSTS:
        env["PGSSLMODE"] = "require"  # 外の DB へは必ず暗号化してつなぐ
    return env


class CommandRunner:
    """pg_dump・psql を動かす。テストでは同じ形の偽物に替える。"""

    def lines(self, command: Sequence[str], env: Mapping[str, str]) -> Iterator[bytes]:
        """標準出力を1行ずつ返す。0 以外で終わったら BackupError。"""
        with tempfile.TemporaryFile() as stderr:
            process = subprocess.Popen(
                list(command), stdout=subprocess.PIPE, stderr=stderr, env=_merged_env(env)
            )
            assert process.stdout is not None
            finished = False
            try:
                yield from process.stdout
                finished = True
            finally:
                process.stdout.close()
                if not finished:  # 読む側が途中でやめたら、コマンドも止める
                    process.kill()
                    process.wait()
            code = process.wait()
            if code != 0:
                stderr.seek(0)
                raise BackupError(f"{_name(command)} が失敗した（{code}）：{_tail(stderr.read())}")

    def output(self, command: Sequence[str], env: Mapping[str, str]) -> str:
        return b"".join(self.lines(command, env)).decode()

    def run_with_input(self, command: Sequence[str], env: Mapping[str, str], path: Path) -> None:
        """ファイルを標準入力に渡して動かす（docker exec でも同じように使えるように）。"""
        with path.open("rb") as stdin:
            result = subprocess.run(
                list(command), stdin=stdin, capture_output=True, env=_merged_env(env)
            )
        if result.returncode != 0:
            raise BackupError(
                f"{_name(command)} が失敗した（{result.returncode}）：{_tail(result.stderr)}"
            )


def _merged_env(env: Mapping[str, str]) -> dict[str, str]:
    return {**os.environ, **env}


def _name(command: Sequence[str]) -> str:
    return " ".join(command[:3])


def _tail(data: bytes, limit: int = 600) -> str:
    return data.decode(errors="replace").strip()[-limit:]


@dataclass
class Tools:
    pg_dump: list[str]
    psql: list[str]

    @classmethod
    def from_settings(cls, settings: Settings) -> Tools:
        return cls(shlex.split(settings.backup_pg_dump), shlex.split(settings.backup_psql))

    def data_dump(self) -> list[str]:
        command = [*self.pg_dump, "--data-only", "--quote-all-identifiers"]
        for table in DATA_TABLES:
            command += ["--table", table]
        return command

    def schema_dump(self) -> list[str]:
        return [*self.pg_dump, "--schema-only", "--quote-all-identifiers", "--schema", "public"]

    def query(self, sql: str) -> list[str]:
        return [*self.psql, "-X", "-A", "-t", "-q", "-v", "ON_ERROR_STOP=1", "-c", sql]

    def apply(self) -> list[str]:
        return [*self.psql, "-X", "-q", "-v", "ON_ERROR_STOP=1", "--single-transaction", "-f", "-"]


def list_migrations(runner: CommandRunner, tools: Tools, env: Mapping[str, str]) -> list[str]:
    return [line for line in runner.output(tools.query(MIGRATIONS_SQL), env).split() if line]


# ---------------------------------------------------------------------- 写しの置き場


class Destination(Protocol):
    def put_file(self, key: str, path: Path, content_type: str) -> None: ...

    def put_bytes(self, key: str, data: bytes, content_type: str) -> None: ...

    def get_file(self, key: str, path: Path) -> None: ...

    def get_bytes(self, key: str) -> bytes: ...

    def keys(self, prefix: str) -> set[str]: ...

    def delete(self, key: str) -> None: ...


class LocalDestination:
    """手元のフォルダ（開発と、復旧の練習）。"""

    def __init__(self, root: Path) -> None:
        self.root = root

    def _path(self, key: str) -> Path:
        path = (self.root / key).resolve()
        if not path.is_relative_to(self.root.resolve()):
            raise BackupError(f"写しの置き場の外を指している：{key}")
        return path

    def put_file(self, key: str, path: Path, content_type: str) -> None:
        target = self._path(key)
        target.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(path, target)

    def put_bytes(self, key: str, data: bytes, content_type: str) -> None:
        target = self._path(key)
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(data)

    def get_file(self, key: str, path: Path) -> None:
        shutil.copyfile(self._path(key), path)

    def get_bytes(self, key: str) -> bytes:
        return self._path(key).read_bytes()

    def keys(self, prefix: str) -> set[str]:
        base = self._path(prefix)
        if not base.exists():
            return set()
        root = self.root.resolve()
        return {p.relative_to(root).as_posix() for p in base.rglob("*") if p.is_file()}

    def delete(self, key: str) -> None:
        self._path(key).unlink(missing_ok=True)


class S3Destination:
    """S3 のバケット。暗号化（KMS）・版の管理・残す期間はバケットの設定で決まる。"""

    def __init__(self, client: Any, bucket: str, prefix: str = "") -> None:
        self.client = client
        self.bucket = bucket
        self.prefix = prefix.strip("/") + "/" if prefix.strip("/") else ""

    def put_file(self, key: str, path: Path, content_type: str) -> None:
        self.client.upload_file(
            str(path), self.bucket, self.prefix + key, ExtraArgs={"ContentType": content_type}
        )

    def put_bytes(self, key: str, data: bytes, content_type: str) -> None:
        self.client.put_object(
            Bucket=self.bucket, Key=self.prefix + key, Body=data, ContentType=content_type
        )

    def get_file(self, key: str, path: Path) -> None:
        self.client.download_file(self.bucket, self.prefix + key, str(path))

    def get_bytes(self, key: str) -> bytes:
        response = self.client.get_object(Bucket=self.bucket, Key=self.prefix + key)
        return response["Body"].read()

    def keys(self, prefix: str) -> set[str]:
        found: set[str] = set()
        paginator = self.client.get_paginator("list_objects_v2")
        for page in paginator.paginate(Bucket=self.bucket, Prefix=self.prefix + prefix):
            for item in page.get("Contents", []):
                found.add(item["Key"][len(self.prefix) :])
        return found

    def delete(self, key: str) -> None:
        # 版の管理があるので、消しても前の版は残す期間のあいだ残る（タスクには版を消す権限がない）
        self.client.delete_object(Bucket=self.bucket, Key=self.prefix + key)


def open_destination(settings: Settings) -> Destination:
    target = settings.backup_target.strip()
    if target.startswith("s3://"):
        import boto3
        from botocore.config import Config

        bucket, _, prefix = target.removeprefix("s3://").partition("/")
        if not bucket:
            raise BackupError("BACKUP_TARGET の s3:// のあとにバケットの名前を書く")
        options: dict[str, Any] = {}
        if settings.backup_s3_endpoint_url:
            # S3 と同じ形の置き場（手元の Supabase Storage など）で試すとき
            options = {
                "endpoint_url": settings.backup_s3_endpoint_url,
                "config": Config(s3={"addressing_style": "path"}),
            }
        return S3Destination(boto3.client("s3", **options), bucket, prefix)
    if target.startswith("file://") or target.startswith("/"):
        root = Path(target.removeprefix("file://"))
        if not root.is_absolute():
            raise BackupError("BACKUP_TARGET の file:// のあとは / で始まるフォルダにする")
        root.mkdir(parents=True, exist_ok=True)
        return LocalDestination(root)
    raise BackupError("BACKUP_TARGET を s3://バケット か file:///フォルダ の形で設定する")


# ---------------------------------------------------------------------- 写真


class PhotoStore(Protocol):
    def approved_photo_paths(self) -> list[str]: ...

    def download_photo(self, path: str) -> bytes: ...

    def upload_photo(self, path: str, data: bytes) -> None: ...


class SupabasePhotoStore:
    """承認済みの写真の一覧（Data API）と、写真のファイル（Storage）。secret キーで読み書きする。"""

    def __init__(self, url: str, secret_key: str, timeout: float = 60.0) -> None:
        if not secret_key:
            raise BackupError("SUPABASE_SECRET_KEY が設定されていません")
        self._client = httpx.Client(
            base_url=url.rstrip("/"), headers={"apikey": secret_key}, timeout=timeout
        )

    def close(self) -> None:
        self._client.close()

    def approved_photo_paths(self) -> list[str]:
        paths: list[str] = []
        while True:
            response = self._client.get(
                "/rest/v1/photos",
                params={
                    "select": "storage_path",
                    "review_status": "eq.approved",
                    "order": "storage_path.asc",
                    "limit": str(_PAGE),
                    "offset": str(len(paths)),
                },
            )
            _raise_for_status(response, "写真の一覧")
            page = [row["storage_path"] for row in response.json()]
            paths += page
            if len(page) < _PAGE:
                return paths

    def download_photo(self, path: str) -> bytes:
        response = self._client.get(f"/storage/v1/object/{PHOTO_BUCKET}/{quote(path, safe='/')}")
        _raise_for_status(response, "写真の取り出し")
        return response.content

    def upload_photo(self, path: str, data: bytes) -> None:
        response = self._client.post(
            f"/storage/v1/object/{PHOTO_BUCKET}/{quote(path, safe='/')}",
            content=data,
            headers={"Content-Type": photo_content_type(path), "x-upsert": "true"},
        )
        _raise_for_status(response, "写真の書き込み")


def _raise_for_status(response: httpx.Response, what: str) -> None:
    if response.status_code >= 400:
        raise BackupError(f"{what}に失敗した：{response.status_code} {response.text[:200]}")


def photo_content_type(path: str) -> str:
    guessed, _ = mimetypes.guess_type(path)
    return guessed or "application/octet-stream"


@dataclass
class PhotoReport:
    approved: int = 0
    uploaded: int = 0
    deleted: int = 0
    failed: int = 0
    deletion_blocked: bool = False  # 消す数が多すぎたので消さなかった（運営が確かめる）


def sync_photos(store: PhotoStore, dest: Destination) -> PhotoReport:
    """承認済みの写真を写しにそろえる。増えた分を写し、なくなった分を写しから消す。"""
    wanted = set(store.approved_photo_paths())
    existing = {key.removeprefix(PHOTO_PREFIX) for key in dest.keys(PHOTO_PREFIX)}
    report = PhotoReport(approved=len(wanted))
    for path in sorted(wanted - existing):
        try:
            dest.put_bytes(
                PHOTO_PREFIX + path, store.download_photo(path), photo_content_type(path)
            )
            report.uploaded += 1
        except Exception as error:
            # パスには利用者の ID が入るので、ログには失敗の種類だけを書く
            logger.warning("failed to back up a photo (%s)", type(error).__name__)
            report.failed += 1
    removed = sorted(existing - wanted)
    if len(removed) > max(PHOTO_DELETE_FLOOR, int(len(existing) * PHOTO_DELETE_RATIO)):
        logger.error(
            "refusing to delete %d of %d photo backups at once", len(removed), len(existing)
        )
        report.deletion_blocked = True
        return report
    for path in removed:
        dest.delete(PHOTO_PREFIX + path)
        report.deleted += 1
    return report


# ---------------------------------------------------------------------- 写す


class RowCounter:
    """pg_dump の出力（COPY の形）から、表ごとの行数を数える。"""

    def __init__(self) -> None:
        self.tables: dict[str, int] = {}
        self._current: str | None = None

    def feed(self, line: bytes) -> None:
        if self._current is None:
            match = _COPY_LINE.match(line)
            if match:
                self._current = f"{match.group(1).decode()}.{match.group(2).decode()}"
                self.tables[self._current] = 0
            return
        if line.rstrip(b"\r\n") == b"\\.":
            self._current = None
            return
        self.tables[self._current] += 1


def sha256_of(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as file:
        for chunk in iter(lambda: file.read(1 << 20), b""):
            digest.update(chunk)
    return digest.hexdigest()


def dump_data(
    runner: CommandRunner, tools: Tools, env: Mapping[str, str], path: Path
) -> RowCounter:
    counter = RowCounter()
    with gzip.open(path, "wb") as out:
        out.write(REPLICA_ROLE)
        for line in runner.lines(tools.data_dump(), env):
            counter.feed(line)
            out.write(line)
        out.write(b"RESET session_replication_role;\n")
    if not counter.tables:
        raise BackupError("データのダンプに表がひとつもない（接続先を確かめる）")
    return counter


def dump_schema(runner: CommandRunner, tools: Tools, env: Mapping[str, str], path: Path) -> None:
    with gzip.open(path, "wb") as out:
        for line in runner.lines(tools.schema_dump(), env):
            out.write(line)


@dataclass
class BackupReport:
    date: str
    tables: int = 0
    rows: int = 0
    latest_migration: str | None = None
    data_bytes: int = 0
    photos: PhotoReport = field(default_factory=PhotoReport)

    @property
    def ok(self) -> bool:
        return self.photos.failed == 0 and not self.photos.deletion_blocked


def backup_date(now: datetime) -> str:
    return now.astimezone(JST).date().isoformat()


def latest_manifest(dest: Destination) -> dict[str, Any] | None:
    """置き場にある、いちばん新しい日の manifest.json。"""
    names = sorted(key for key in dest.keys(DB_PREFIX) if key.endswith("/" + MANIFEST_FILE))
    return json.loads(dest.get_bytes(names[-1])) if names else None


def check_source_has_users(counter: RowCounter, dest: Destination) -> None:
    """これまでの写しには利用者がいたのに、写す元が空なら止める。

    復旧の途中の空のプロジェクトなどを写して、その日の写しを上書きしないため。
    """
    if counter.tables.get("auth.users", 0) > 0:
        return
    previous = latest_manifest(dest)
    if previous and previous.get("tables", {}).get("auth.users", 0) > 0:
        raise BackupError(
            "写す元の DB に利用者がいない（前の写しにはいた）。接続先が本番かを確かめる"
            "（復旧の途中なら、戻し終わるまで写さない）"
        )


def run_backup(
    settings: Settings,
    dest: Destination,
    store: PhotoStore,
    runner: CommandRunner | None = None,
    now: datetime | None = None,
) -> BackupReport:
    runner = runner or CommandRunner()
    tools = Tools.from_settings(settings)
    env = libpq_env(settings.database_url)
    moment = now or datetime.now(UTC)
    report = BackupReport(date=backup_date(moment))
    prefix = f"{DB_PREFIX}{report.date}/"
    with tempfile.TemporaryDirectory() as tmp:
        data_path = Path(tmp) / DATA_FILE
        schema_path = Path(tmp) / SCHEMA_FILE
        counter = dump_data(runner, tools, env, data_path)
        check_source_has_users(counter, dest)
        dump_schema(runner, tools, env, schema_path)
        migrations = list_migrations(runner, tools, env)
        files: dict[str, dict[str, Any]] = {}
        for name, path in ((DATA_FILE, data_path), (SCHEMA_FILE, schema_path)):
            dest.put_file(prefix + name, path, "application/gzip")
            files[name] = {"sha256": sha256_of(path), "bytes": path.stat().st_size}
        report.photos = sync_photos(store, dest)
        manifest = {
            "version": MANIFEST_VERSION,
            "created_at": moment.astimezone(UTC).isoformat(),
            "date": report.date,
            "latest_migration": migrations[-1] if migrations else None,
            "migrations": migrations,
            "tables": dict(sorted(counter.tables.items())),
            "files": files,
            "photos": report.photos.approved - report.photos.failed,
        }
        # 置き場に manifest.json があれば、その日の写しはそろっている
        dest.put_bytes(
            prefix + MANIFEST_FILE,
            json.dumps(manifest, ensure_ascii=False, indent=2).encode(),
            "application/json",
        )
    report.tables = len(counter.tables)
    report.rows = sum(counter.tables.values())
    report.latest_migration = manifest["latest_migration"]
    report.data_bytes = files[DATA_FILE]["bytes"]
    return report


# ---------------------------------------------------------------------- 戻す


@dataclass
class RestoreReport:
    date: str
    tables: int = 0
    rows: int = 0
    mismatches: dict[str, list[int]] = field(default_factory=dict)  # 表 → [写しの行数, 戻した行数]
    photos_uploaded: int = 0
    photos_failed: int = 0
    photos_missing: int = 0  # 承認済みなのに写しに写真がない（運営が出し直しをお願いする）
    pending_age_verifications: int = 0  # 書類の画像は写さないので、出し直してもらう
    pending_photos: int = 0  # 審査前の写真は写さないので、出し直してもらう

    @property
    def ok(self) -> bool:
        return not self.mismatches and self.photos_failed == 0


def _quoted(table: str) -> str:
    schema, _, name = table.partition(".")
    return f'"{schema}"."{name}"'


def _scalar_rows(
    runner: CommandRunner, tools: Tools, env: Mapping[str, str], sql: str
) -> list[str]:
    return [line for line in runner.output(tools.query(sql), env).splitlines() if line]


def count_rows(
    runner: CommandRunner, tools: Tools, env: Mapping[str, str], tables: Sequence[str]
) -> dict[str, int]:
    if not tables:
        return {}
    sql = " union all ".join(
        f"select '{table}', count(*) from {_quoted(table)}" for table in tables
    )
    counts: dict[str, int] = {}
    for line in _scalar_rows(runner, tools, env, sql):
        table, _, value = line.rpartition("|")
        counts[table] = int(value)
    return counts


def check_target_is_new(runner: CommandRunner, tools: Tools, env: Mapping[str, str]) -> None:
    """戻す先に利用者がいたら止める（本番を消して上書きしないため）。"""
    counts = count_rows(runner, tools, env, ["auth.users", "public.profiles"])
    if any(counts.values()):
        raise BackupError(
            f"戻す先にすでに利用者がいる（auth.users {counts.get('auth.users', 0)}人）。"
            "マイグレーションだけを当てた新しいプロジェクトにだけ戻せる"
        )


def check_migrations(manifest: Mapping[str, Any], applied: Sequence[str]) -> None:
    expected = list(manifest.get("migrations") or [])
    if list(applied) == expected:
        return
    missing = sorted(set(expected) - set(applied))
    extra = sorted(set(applied) - set(expected))
    raise BackupError(
        "戻す先のマイグレーションが写しと違う。写しの最後のマイグレーション "
        f"{manifest.get('latest_migration')} までを当ててから戻す"
        f"（足りない：{', '.join(missing) or 'なし'}／多い：{', '.join(extra) or 'なし'}）"
    )


def write_restore_sql(manifest: Mapping[str, Any], data_gz: Path, out: Path) -> None:
    """マイグレーションが入れた初期の行を空にしてから、写しのデータを流す SQL を作る。"""
    public_tables = [t for t in manifest["tables"] if t.startswith("public.")]
    with out.open("wb") as sql, gzip.open(data_gz, "rb") as data:
        sql.write(REPLICA_ROLE)
        if public_tables:
            listed = ", ".join(_quoted(t) for t in public_tables)
            sql.write(f"TRUNCATE TABLE {listed} RESTART IDENTITY CASCADE;\n".encode())
        shutil.copyfileobj(data, sql)


def restore_photos(dest: Destination, store: PhotoStore, report: RestoreReport) -> None:
    wanted = set(store.approved_photo_paths())  # 戻した DB の承認済みの写真
    available = {key.removeprefix(PHOTO_PREFIX) for key in dest.keys(PHOTO_PREFIX)}
    report.photos_missing = len(wanted - available)
    for path in sorted(wanted & available):
        try:
            store.upload_photo(path, dest.get_bytes(PHOTO_PREFIX + path))
            report.photos_uploaded += 1
        except Exception as error:
            logger.warning("failed to restore a photo (%s)", type(error).__name__)
            report.photos_failed += 1


PENDING_SQL = (
    "select (select count(*) from public.age_verifications where status = 'pending'), "
    "(select count(*) from public.photos where review_status = 'pending')"
)


def run_restore(
    settings: Settings,
    dest: Destination,
    store: PhotoStore | None,
    day: str,
    runner: CommandRunner | None = None,
) -> RestoreReport:
    runner = runner or CommandRunner()
    tools = Tools.from_settings(settings)
    env = libpq_env(settings.database_url)
    prefix = f"{DB_PREFIX}{day}/"
    manifest = json.loads(dest.get_bytes(prefix + MANIFEST_FILE))
    if manifest.get("version") != MANIFEST_VERSION:
        raise BackupError(f"写しの形（version {manifest.get('version')}）に対応していない")
    try:
        applied = list_migrations(runner, tools, env)
    except BackupError as error:
        raise BackupError(f"戻す先にマイグレーションが当たっていない（{error}）") from error
    check_migrations(manifest, applied)
    check_target_is_new(runner, tools, env)
    report = RestoreReport(date=day)
    with tempfile.TemporaryDirectory() as tmp:
        data_gz = Path(tmp) / DATA_FILE
        dest.get_file(prefix + DATA_FILE, data_gz)
        if sha256_of(data_gz) != manifest["files"][DATA_FILE]["sha256"]:
            raise BackupError(f"{DATA_FILE} が壊れている（SHA-256 が写したときと違う）")
        restore_sql = Path(tmp) / "restore.sql"
        write_restore_sql(manifest, data_gz, restore_sql)
        runner.run_with_input(tools.apply(), env, restore_sql)
    expected: dict[str, int] = manifest["tables"]
    actual = count_rows(runner, tools, env, list(expected))
    report.tables = len(expected)
    report.rows = sum(actual.values())
    report.mismatches = {
        table: [count, actual.get(table, -1)]
        for table, count in expected.items()
        if actual.get(table) != count
    }
    if store is not None:
        restore_photos(dest, store, report)
    pending = _scalar_rows(runner, tools, env, PENDING_SQL)
    if pending:
        age, _, photos = pending[0].partition("|")
        report.pending_age_verifications = int(age)
        report.pending_photos = int(photos)
    return report


# ---------------------------------------------------------------------- 起動


def _parse_args(argv: Sequence[str] | None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(prog="python -m sakini_worker.backup")
    commands = parser.add_subparsers(dest="command")
    restore = commands.add_parser("restore", help="写しを新しいプロジェクトへ戻す")
    restore.add_argument("--date", required=True, help="戻す写しの日付（日本時間。例 2026-12-01）")
    photos = restore.add_mutually_exclusive_group()
    photos.add_argument("--skip-photos", action="store_true", help="写真は戻さない")
    photos.add_argument(
        "--photos-only",
        action="store_true",
        help="写真だけを戻す（DB を戻したあと、写真の一部が戻らなかったときにもう一度流す）",
    )
    return parser.parse_args(argv)


def _require(settings: Settings) -> None:
    missing = [
        name
        for name, value in (
            ("DATABASE_URL", settings.database_url),
            ("BACKUP_TARGET", settings.backup_target),
        )
        if not value
    ]
    if missing:
        raise BackupError(f"{'・'.join(missing)} が設定されていません")


def _restore(settings: Settings, day: str, skip_photos: bool, photos_only: bool) -> int:
    dest = open_destination(settings)
    store = (
        None
        if skip_photos
        else SupabasePhotoStore(settings.supabase_url, settings.supabase_secret_key)
    )
    try:
        if photos_only and store is not None:
            report = RestoreReport(date=day)
            restore_photos(dest, store, report)  # 同じパスは上書きするので、何度流してもよい
        else:
            report = run_restore(settings, dest, store, day)
    finally:
        if isinstance(store, SupabasePhotoStore):
            store.close()
    line = json.dumps(asdict(report), ensure_ascii=False)
    logger.info("restore finished: %s", line)
    print(line)
    return 0 if report.ok else 1


def _backup(settings: Settings) -> BackupReport:
    dest = open_destination(settings)
    store = SupabasePhotoStore(settings.supabase_url, settings.supabase_secret_key)
    try:
        return run_backup(settings, dest, store)
    finally:
        store.close()


def main(argv: Sequence[str] | None = None, settings: Settings | None = None) -> None:
    import sentry_sdk

    from sakini_worker.observability import (
        BACKUP_MONITOR_SLUG,
        backup_monitor_config,
        configure_logging,
        init_sentry,
    )

    args = _parse_args(argv)
    configure_logging()
    # 写真の1枚ごとの URL（利用者の ID が入る）を、要求のたびにログへ出さない
    logging.getLogger("httpx").setLevel(logging.WARNING)
    settings = settings or get_settings()
    try:
        _require(settings)
        if args.command == "restore":
            # 戻すのは運営が手で動かすときだけ（Sentry Crons の見張りの対象にしない）
            sys.exit(_restore(settings, args.date, args.skip_photos, args.photos_only))
        monitored = init_sentry(settings, "backup")
        if monitored:
            with sentry_sdk.monitor(
                monitor_slug=BACKUP_MONITOR_SLUG,
                monitor_config=backup_monitor_config(settings),  # type: ignore[arg-type]
            ):
                report = _backup(settings)
        else:
            report = _backup(settings)
    except BackupError as error:
        logger.error("%s failed: %s", args.command or "backup", error)
        sentry_sdk.capture_message(f"{args.command or 'backup'} failed: {error}", level="error")
        sentry_sdk.flush()
        sys.exit(1)
    except Exception:
        logger.exception("%s failed", args.command or "backup")
        sentry_sdk.flush()
        sys.exit(1)
    line = json.dumps({**asdict(report), "ok": report.ok}, ensure_ascii=False)
    logger.info("backup finished: %s", line)
    print(line)
    sentry_sdk.flush()
    # 写真の一部が写せなかった・消しすぎを止めたときは、失敗として運営に知らせる
    sys.exit(0 if report.ok else 1)


if __name__ == "__main__":
    main()
