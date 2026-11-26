"""日次バッチの負荷試験（手元の Supabase だけで動かす。Claude は呼ばないので費用はかからない）。

  cd apps/worker
  uv run python evals/load/batch_load.py --users 2000 --concurrency 4

1. 手元の DB（pnpm db:start）に、架空の利用者を --users 人入れる
   （メールは loadtest-*@example.invalid）
2. 日次バッチ（DailyMatchingBatch）を、本物の DB の読み書き（SupabaseRepository）と、
   時間のかかる仮の会話エンジンで動かす。仮のエンジンは --session-seconds 秒待ってから、
   仮の会話・判定と、--tokens-per-session のトークン数を返す
3. 段階ごとの時間・会話の数・トークン数と、本番の会話の時間（--real-session-seconds）での
   所要時間の見込みを出す
4. --nights で、続けて何晩か動かす（2晩目からは、前の晩に会話した組を除いて選ぶ）
5. 入れた利用者を消す（--keep で残す。次の実行の前にも、残っていれば消す）

手元の DB にある、ほかの利用者（E2E のデータなど）は、候補にも会話にも入れない。
本番や手元以外の DB では動かない（URL が 127.0.0.1 か localhost でなければ止まる）。
"""

from __future__ import annotations

import argparse
import json
import os
import random
import subprocess
import tempfile
import threading
import time
from collections import Counter
from dataclasses import replace
from datetime import datetime, timedelta
from typing import Any
from urllib.parse import urlparse
from zoneinfo import ZoneInfo

from sakini_worker import batch as batch_module
from sakini_worker.batch import BatchReport, DailyMatchingBatch
from sakini_worker.config import Settings
from sakini_worker.engine import EngineConfig, PersonaInput, SessionResult
from sakini_worker.engine.mock import MockEngine
from sakini_worker.repository import SupabaseRepository

JST = ZoneInfo("Asia/Tokyo")
EMAIL_PATTERN = "loadtest-%@example.invalid"
DEFAULT_DB_URL = "postgresql://postgres:postgres@127.0.0.1:54322/postgres"
LOCAL_HOSTS = {"127.0.0.1", "localhost", "::1"}

# 住む人の多い都道府県ほど多く（東京・神奈川・大阪・埼玉・愛知・千葉 など）。残りは1ずつ
PREFECTURES = (
    ["13"] * 30
    + ["14"] * 10
    + ["27"] * 9
    + ["11"] * 7
    + ["23"] * 6
    + ["12"] * 6
    + ["40"] * 5
    + ["01"] * 4
    + [f"{code:02d}" for code in range(2, 48)]
)
# 希望する居住地の例（近くの都道府県）
NEARBY = {
    "13": ["11", "12", "13", "14"],
    "14": ["13", "14"],
    "11": ["11", "13"],
    "12": ["12", "13"],
    "27": ["26", "27", "28"],
    "23": ["21", "23", "24"],
    "40": ["40", "41", "43"],
}
INTERESTS = ["movies", "music", "travel", "cooking", "sports", "reading", "games", "cafe"]
PRIORITIES = ["family", "work", "hobby", "health", "money", "friends"]


def _require_local(url: str, what: str) -> None:
    host = urlparse(url).hostname or ""
    if host not in LOCAL_HOSTS:
        raise SystemExit(f"{what} が手元（127.0.0.1・localhost）ではないので止めました：{host}")


def _psql(db_url: str, sql: str) -> str:
    with tempfile.NamedTemporaryFile("w", suffix=".sql", delete=False, encoding="utf-8") as f:
        f.write(sql)
        path = f.name
    try:
        done = subprocess.run(
            ["psql", db_url, "-v", "ON_ERROR_STOP=1", "-qAt", "-f", path],
            check=True,
            capture_output=True,
            text=True,
        )
        return done.stdout.strip()
    finally:
        os.unlink(path)


# ---------------------------------------------------------------------------- 利用者を入れる


def synthetic_people(n: int, seed: int, loose: bool) -> list[dict[str, Any]]:
    """架空の利用者（--loose は、年齢と居住地の希望を広くして、組み合わせが最も多くなる形）。"""
    rnd = random.Random(seed)
    people = []
    for i in range(1, n + 1):
        male = rnd.random() < 0.55
        pref = rnd.choice(PREFECTURES)
        low = 18 if loose else rnd.randint(20, 35)
        high = 60 if loose else low + rnd.randint(5, 15)
        wanted = [] if loose or rnd.random() < 0.3 else NEARBY.get(pref, [pref])
        people.append(
            {
                "email": f"loadtest-{i:06d}@example.invalid",
                "name": f"負荷試験{i}",
                "gender": "male" if male else "female",
                "seeking": "female" if male else "male",
                "birth": f"{rnd.randint(1976, 2005)}-{rnd.randint(1, 12):02d}-15",
                "pref": pref,
                "hard": {
                    "age_range": {"min": low, "max": high},
                    "prefectures": wanted,
                    "smoking": rnd.choice(["never"] * 8 + ["sometimes", "daily"]),
                    "partner_smoking": "any"
                    if loose
                    else rnd.choice(["any", "prefer_non_smoker", "non_smoker_only"]),
                    "wants_children": rnd.choice(["yes", "no", "undecided"]),
                    "children_dealbreaker": False if loose else rnd.random() < 0.3,
                },
                "style": {
                    "tone": rnd.choice(["polite", "casual"]),
                    "message_length": rnd.choice(["short", "medium", "long"]),
                    "emoji": rnd.choice(["none", "sometimes", "often"]),
                    "interests": rnd.sample(INTERESTS, 3),
                    "values": {
                        "life_priorities": rnd.sample(PRIORITIES, 2),
                        "marriage_intent": rnd.choice(["within_1_year", "within_3_years", "any"]),
                        "weekend_style": rnd.choice(["indoor", "outdoor"]),
                    },
                },
            }
        )
    return people


def remove_people(db_url: str) -> int:
    """入れた利用者を消す（プロフィール・ペルソナ・会話・提案は、利用者に付いて消える）。"""
    out = _psql(
        db_url,
        f"with gone as (delete from auth.users where email like '{EMAIL_PATTERN}' returning 1) "
        "select count(*) from gone;",
    )
    return int(out or 0)


def seed_people(db_url: str, people: list[dict[str, Any]]) -> list[str]:
    data = json.dumps(people, ensure_ascii=False)
    assert "$seed$" not in data
    sql = f"""
begin;
create temp table lt_seed on commit drop as
  select * from jsonb_to_recordset($seed${data}$seed$::jsonb)
    as x(email text, name text, gender text, seeking text, birth date, pref text,
         hard jsonb, style jsonb);
insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
                        raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
select '00000000-0000-0000-0000-000000000000', gen_random_uuid(), 'authenticated',
       'authenticated', s.email, '', now(), '{{"provider":"email","providers":["email"]}}', '{{}}',
       now(), now()
from lt_seed s;
update public.profiles p
set display_name = s.name, gender = s.gender::public.gender,
    seeking_gender = s.seeking::public.gender, birth_date = s.birth, prefecture = s.pref,
    status = 'active', age_verified_at = now(), email_notifications = true
from lt_seed s join auth.users u on u.email = s.email
where p.user_id = u.id;
insert into public.agent_personas (user_id, version, persona_text, hard_constraints, style,
                                   is_active, generator_name, generator_version)
select u.id, 1, s.name || 'さんの人物像（負荷試験）', s.hard, s.style, true, 'loadtest', '0'
from lt_seed s join auth.users u on u.email = s.email;
commit;
select string_agg(id::text, ',' order by id) from auth.users where email like '{EMAIL_PATTERN}';
"""
    out = _psql(db_url, sql)
    return out.split(",") if out else []


# ---------------------------------------------------------------------------- 動かす部品


class SlowEngine:
    """待ってから、仮の会話と判定を返す（本物の会話の時間とトークン数の代わり）。"""

    name = "loadtest"
    version = "0"

    def __init__(self, seconds: float, tokens: int) -> None:
        self._inner = MockEngine()
        self._seconds = seconds
        self._tokens = tokens

    def run(self, a: PersonaInput, b: PersonaInput, cfg: EngineConfig) -> SessionResult:
        time.sleep(self._seconds)
        result = self._inner.run(a, b, cfg)
        # 評価の記録の内訳（1件 約 3.5万トークン）に近い割合で分ける
        usage = {
            "input_tokens": round(self._tokens * 0.25),
            "output_tokens": round(self._tokens * 0.09),
            "cache_creation_input_tokens": round(self._tokens * 0.15),
            "cache_read_input_tokens": round(self._tokens * 0.51),
        }
        usage["total_tokens"] = sum(usage.values())
        return replace(result, token_usage=usage)


class CountingNotifier:
    def __init__(self) -> None:
        self.sent = 0

    def send(self, to: str, subject: str, text: str) -> bool:
        self.sent += 1
        return True


class ScopedRepository(SupabaseRepository):
    """入れた利用者だけを候補と会話にし、DB の読み書きにかかった時間を数える。"""

    def __init__(self, url: str, key: str, people: set[str]) -> None:
        super().__init__(url, key)
        self._people = people
        self.seconds: Counter[str] = Counter()
        self.calls: Counter[str] = Counter()
        self._lock = threading.Lock()

    def _timed(self, name: str, started: float) -> None:
        with self._lock:
            self.seconds[name] += time.perf_counter() - started
            self.calls[name] += 1

    def list_matching_candidates(self) -> list[dict[str, Any]]:
        t = time.perf_counter()
        rows = [r for r in super().list_matching_candidates() if r["user_id"] in self._people]
        self._timed("候補の読み込み", t)
        return rows

    def list_excluded_pairs(self) -> list[tuple[str, str]]:
        t = time.perf_counter()
        rows = super().list_excluded_pairs()
        self._timed("除く組の読み込み", t)
        return rows

    def create_agent_sessions(self, rows: list[dict[str, Any]]) -> int:
        t = time.perf_counter()
        count = super().create_agent_sessions(rows)
        self._timed("会話を作る", t)
        return count

    def list_queued_picks(self) -> list[dict[str, Any]]:
        # さがすで選んだ記録も、入れた利用者の分だけにする（ほかの利用者の記録を閉じない）
        return [
            r
            for r in super().list_queued_picks()
            if r["picker_id"] in self._people and r["target_id"] in self._people
        ]

    def save_discover_lists(self, run_date: Any, lists: Any) -> int:
        t = time.perf_counter()
        count = super().save_discover_lists(run_date, lists)
        self._timed("さがすの一覧の保存", t)
        return count

    def list_queued_sessions(self, limit: int = 5000) -> list[dict[str, Any]]:
        t = time.perf_counter()
        rows = [
            r
            for r in super().list_queued_sessions(limit)
            if r["user_a"] in self._people and r["user_b"] in self._people
        ]
        self._timed("未実行の会話の読み込み", t)
        return rows

    def claim_session(self, *args: Any, **kwargs: Any) -> bool:
        t = time.perf_counter()
        claimed = super().claim_session(*args, **kwargs)
        self._timed("会話ごと：取り出す", t)
        return claimed

    def complete_agent_session(self, *args: Any, **kwargs: Any) -> list[dict[str, Any]]:
        t = time.perf_counter()
        rows = super().complete_agent_session(*args, **kwargs)
        self._timed("会話ごと：保存と提案", t)
        return rows

    def get_notification_targets(self, user_ids: Any) -> Any:
        t = time.perf_counter()
        targets = super().get_notification_targets(user_ids)
        self._timed("通知の宛先の読み込み", t)
        return targets


# ---------------------------------------------------------------------------- 実行と報告


def run(args: argparse.Namespace) -> None:
    settings = Settings(batch_concurrency=args.concurrency)
    _require_local(settings.supabase_url, "SUPABASE_URL")
    _require_local(args.db_url, "--db-url")

    removed = remove_people(args.db_url)
    if removed:
        print(f"前回の負荷試験の利用者 {removed}人を消しました")
    people = synthetic_people(args.users, args.seed, args.loose)
    t = time.perf_counter()
    ids = seed_people(args.db_url, people)
    print(f"架空の利用者 {len(ids)}人を入れました（{time.perf_counter() - t:.1f}秒）")

    limit_before = None
    if args.token_limit is not None:
        limit_before = _psql(
            args.db_url,
            "select value::text from public.service_settings where key = 'daily_token_limit';",
        )
        _psql(
            args.db_url,
            "update public.service_settings set value = to_jsonb("
            f"{int(args.token_limit)}::bigint) where key = 'daily_token_limit';",
        )

    repo = ScopedRepository(settings.supabase_url, settings.supabase_secret_key, set(ids))
    notifier = CountingNotifier()
    select_seconds = 0.0
    original_select = batch_module.select_pairs

    def timed_select(*a: Any, **k: Any) -> Any:
        nonlocal select_seconds
        t0 = time.perf_counter()
        try:
            return original_select(*a, **k)
        finally:
            select_seconds += time.perf_counter() - t0

    batch_module.select_pairs = timed_select
    start = datetime.now(JST)
    try:
        engine = SlowEngine(args.session_seconds, args.tokens_per_session)
        for night in range(args.nights):
            when = start + timedelta(days=night)
            job = DailyMatchingBatch(repo, engine, notifier, settings, now=lambda w=when: w)
            repo.seconds.clear()
            repo.calls.clear()
            notifier.sent = 0
            select_seconds = 0.0
            t = time.perf_counter()
            report = job.run()
            total = time.perf_counter() - t
            _print_report(args, night + 1, report, total, select_seconds, repo, notifier)
    finally:
        batch_module.select_pairs = original_select
        repo.close()
        if limit_before is not None:
            _psql(
                args.db_url,
                f"update public.service_settings set value = '{limit_before}'::jsonb "
                "where key = 'daily_token_limit';",
            )
        if not args.keep:
            print(f"入れた利用者 {remove_people(args.db_url)}人を消しました")


def _print_report(
    args: argparse.Namespace,
    night: int,
    report: BatchReport,
    total: float,
    select_seconds: float,
    repo: ScopedRepository,
    notifier: CountingNotifier,
) -> None:
    ran = report.completed + report.discarded + report.retry_later + report.failed
    waiting = ran * args.session_seconds / args.concurrency
    overhead = max(0.0, total - waiting)
    print()
    loose = "、条件を広く" if args.loose else ""
    print(f"## 日次バッチの負荷試験（{args.users}人{loose}、{night}晩目）")
    print()
    print(f"- 候補 {report.candidates}人、作った会話 {report.created_sessions}件、")
    print(
        f"  実行 {ran}件（完了 {report.completed}・双方 OK {report.matched_pairs}・破棄 "
        f"{report.discarded}・失敗 {report.failed + report.retry_later}）、"
        f"トークン上限で翌日へ {report.deferred}件"
    )
    print(
        f"- トークン {report.tokens_used:,}（上限 {report.token_limit or 0:,}）、"
        f"通知したメール {notifier.sent}通"
    )
    print(
        f"- かかった時間 {total:.1f}秒（並列 {args.concurrency}、会話1件 {args.session_seconds}秒の"
        f"仮のエンジン）。うち候補ペアの選定 {select_seconds:.1f}秒"
    )
    print("- DB の読み書き（合計の秒数。会話ごとのものは並列で重なる）：")
    for name, seconds in sorted(repo.seconds.items(), key=lambda kv: -kv[1]):
        calls = repo.calls[name]
        print(f"  - {name}：{seconds:.2f}秒（{calls}回、1回 {seconds / calls * 1000:.0f}ミリ秒）")
    print()
    print(
        f"本番の見込み（会話1件 {args.real_session_seconds:.0f}秒、"
        "会話以外の時間はこの実行と同じ）："
    )
    for concurrency in sorted({4, 8, 16, args.concurrency}):
        hours = (overhead + ran * args.real_session_seconds / concurrency) / 3600
        print(f"- 並列 {concurrency}：約 {hours:.1f}時間")


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--users", type=int, default=1000, help="入れる利用者の数")
    parser.add_argument("--concurrency", type=int, default=4, help="BATCH_CONCURRENCY")
    parser.add_argument("--session-seconds", type=float, default=0.05, help="仮の会話1件の秒数")
    parser.add_argument(
        "--real-session-seconds",
        type=float,
        default=23.0,
        help="本番の会話1件の秒数（見込みに使う。評価の1件の時間の中央値）",
    )
    parser.add_argument(
        "--tokens-per-session",
        type=int,
        default=35000,
        help="会話1件のトークン数（キャッシュを含む。評価の記録の1件あたり）",
    )
    parser.add_argument(
        "--token-limit",
        type=int,
        default=None,
        help="この実行だけ日次のトークン上限（daily_token_limit）を変える（終わったら戻す）",
    )
    parser.add_argument("--loose", action="store_true", help="年齢と居住地の希望を広くする")
    parser.add_argument("--nights", type=int, default=1, help="続けて動かす晩の数")
    parser.add_argument("--seed", type=int, default=20261125)
    parser.add_argument("--db-url", default=DEFAULT_DB_URL, help="手元の DB（psql で入れる）")
    parser.add_argument("--keep", action="store_true", help="入れた利用者を消さない")
    run(parser.parse_args())


if __name__ == "__main__":
    main()
