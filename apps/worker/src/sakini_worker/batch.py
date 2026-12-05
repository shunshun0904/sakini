"""日次バッチ run_daily_matching（EventBridge Scheduler が毎晩1時ごろ ECS のタスクとして起動する）。

  python -m sakini_worker.batch

AIマッチング（組を選ぶ）→ AI どうしの数晩の会話 → 人が会話を見て本マッチングを決める
（設計判断 197）。
  1. 期限切れの提案を閉じる
  2. 対象者を抽出（提供エリア内で、年齢確認済みの利用中の利用者。DB 関数 list_matching_candidates）
  3. 候補ペアを選定（双方向の条件、ブロックと過去のペアを除外、1人1晩2組まで。毎晩の自動の
     AIマッチングを止めた人は選ばない。matching.select_pairs）
  4. その晩の AI どうしの会話を作る。続きの晩（2晩目から）を先に、新しい会話（1晩目）を後に。
     1晩に6発言を作り、発言を見せる前に安全を確かめ、最後の晩は2人の AI の判定（AIの感想）も作る。
     日次のトークン上限に届きそうなら、残りは翌日へ回す
  5. 発言に見せる時刻を割り当てて残す（深夜1〜6時を除き、3分の2を19時〜翌1時に。talk_schedule）。
     1晩目を残すと、2人に提案（AIマッチング）ができる（最初の発言が見えたときから本人に見せる）
  6. 連絡先などが含まれていた晩は捨てる。不適切な内容（勧誘・差別など）が見つかった晩は、
     本人に見せずに残して会話を終え、運営に知らせる（設計判断 101）

AIマッチングの始まりと会話の終わりは、10分ごとのジョブ（talk_notifications）が、
見える時刻を過ぎてから知らせる（このバッチでは知らせない）。

さがす（設計判断 122）：3. の前に、本人が選んだお相手との会話を作り
（毎晩の枠とは別。距離の条件は使わない）、3. の後に、その日（朝から）の一覧の候補を作り直す
（matching.rank_partners）。

途中で止まっても、同じ晩を二重に話さない（会話の status・days_done・last_talk_on で判定）。
失敗した晩は次の実行でもう一度試し、BATCH_MAX_ATTEMPTS 回で諦める（1晩目なら会話を作らずに、
2晩目からは見えている所までで会話を終える）。
"""

from __future__ import annotations

import json
import logging
import random
import sys
from collections import Counter, deque
from collections.abc import Callable, Mapping
from concurrent.futures import FIRST_COMPLETED, Future, ThreadPoolExecutor, wait
from dataclasses import asdict, dataclass, field
from datetime import date, datetime, timedelta
from typing import Any
from zoneinfo import ZoneInfo

from sakini_worker.compatibility import is_compatible
from sakini_worker.config import Settings, get_settings
from sakini_worker.engine import ConversationEngine, NightConfig, NightResult, PersonaInput, Turn
from sakini_worker.engine.base import CONCERN_CATEGORIES, CONCERN_LABELS, NOTIFY_ONLY_CONCERNS
from sakini_worker.llm_errors import is_api_unavailable, is_spend_limit_reached
from sakini_worker.matching import Candidate, pair_key, rank_partners, select_pairs
from sakini_worker.notify import Notifier
from sakini_worker.persona import PersonaGenerator
from sakini_worker.repository import Repository
from sakini_worker.services import (
    PreconditionError,
    UnsafeConversationError,
    generate_persona,
    persona_input,
    talk_night_safely,
)
from sakini_worker.talk_schedule import TalkSchedule, reveal_times

logger = logging.getLogger("sakini_worker.batch")

JST = ZoneInfo("Asia/Tokyo")
DEFAULT_PLAN = {
    "daily_sessions": 2,
    "max_turns": 12,
    "proposal_ttl_hours": 72,
    "max_pending_proposals": 5,
    "talk_days": 3,
    "turns_per_day": 6,
}
# 友だち紹介の特典（女性）：期間中は毎晩のAIマッチングが2倍（一晩に2人→4人。設計判断 164・197。
# 共有の REFERRAL_AI_BONUS_MULTIPLIER と合わせる。期間の日数は DB が決める）
REFERRAL_AI_BONUS_MULTIPLIER = 2
# 事前登録の間の挙動テスト（設計判断 141）：架空の利用者が自動で「いいね」する割合と、
# 本人らしさの評価の幅
TEST_AGENT_LIKE_RATE = 0.6
TEST_AGENT_LIKENESS = (3, 5)


@dataclass
class BatchReport:
    run_date: str
    engine: str
    phase: str = "live"  # サービスの段階（prelaunch のあいだは会話を作らない）
    # 事前登録の間の挙動テスト（設計判断 141）：架空の利用者とテスト用アカウントのあいだだけで
    # 動かした晩か。架空の利用者が自動で返事をした数（いいね・見送る）と、
    # その返事でできた本マッチングの数
    test_only: bool = False
    test_agent_likes: int = 0
    test_agent_passes: int = 0
    test_agent_matches: int = 0
    refreshed_personas: int = 0  # 質問票を直した人の、あなたのAIを作り直した数
    purged_locations: int = 0  # 最後の更新から90日たって消した位置情報（設計判断 118）
    expired_proposals: int = 0
    stale_sessions: int = 0
    candidates: int = 0
    auto_matching_off: int = 0  # 候補のうち、毎晩の自動のAIマッチングを止めている人（設計判断 197）
    created_sessions: int = 0
    # さがす（設計判断 122）：選ばれたお相手との会話を作った数・作れずに閉じた選んだ記録・
    # 済んでから30日たって消した選んだ記録・一覧の候補を作り直した人数
    picked_sessions: int = 0
    skipped_picks: int = 0
    pruned_picks: int = 0
    discover_lists: int = 0
    queued_sessions: int = 0  # 今夜1晩目を話す会話（前の日からの持ち越しを含む）
    removed_sessions: int = 0  # 対象から外れた人を含む、まだ始めていない会話（取り消し）
    # 数晩の会話（設計判断 197）：今夜、続き（2晩目から）を話す会話と、話す人がいま続けられない
    # （利用停止・退会・本人確認のやり直し中など）ので、見えている所までで終えた会話
    talks_to_continue: int = 0
    unavailable_talks: int = 0
    saved_nights: int = 0  # 発言を残した晩の数（1晩目も続きの晩も）
    started_talks: int = 0  # 1晩目を残して、2人に AIマッチングを作った会話
    finished_talks: int = 0  # 最後の晩まで話し終え、AIの感想を残した会話
    # 不適切な内容が見つかり、その晩の発言を本人に見せずに終えた会話（設計判断 101）
    withheld_talks: int = 0
    stopped_talks: int = 0  # 残す前に会話が止まっていた（ブロック・本マッチング・退会など）
    # 連絡先などを含んでいたため、その晩の発言を捨てた（1晩目はあきらめ、2晩目からはやり直す）
    discarded: int = 0
    # 安全の確かめと判定の AI が、会話に出るべきでない内容（勧誘・差別など）を見つけた会話と、
    # 種類ごとの数（設計判断 101。勧誘の前ぶれは知らせるだけ。設計判断 104）
    flagged_sessions: int = 0
    flags: dict[str, int] = field(default_factory=dict)
    retry_later: int = 0
    failed: int = 0
    deferred: int = 0  # トークン上限のため翌日へ回した
    # Claude API が使えず、試した回数に数えずに翌日へ戻した会話と、
    # そのために始めなかった会話（設計判断 86）
    api_unavailable: int = 0
    deferred_for_api: int = 0
    persona_refresh_unavailable: int = 0  # Claude API が使えず作り直せなかった、あなたのAI
    # そのうち、月の支払い上限に当たったもの（翌月1日まで止まる。設計判断 154）
    api_spend_limit_reached: bool = False
    tokens_used: int = 0
    token_limit: int | None = None
    errors: list[str] = field(default_factory=list)


@dataclass(frozen=True)
class _Night:
    """今夜話す、1つの会話の1晩分。"""

    session_id: str
    attempt: int  # これまでに試した回数（今夜の分は含まない）
    day: int  # 何晩目か（1 なら queued から始める）
    talk_days: int
    turns: int
    ttl_hours: int  # 会話が終わってから返事を待つ時間
    a: Candidate
    b: Candidate


@dataclass(frozen=True)
class _Outcome:
    # saved / withheld / stopped / discarded / retry / failed / skipped / unavailable
    kind: str
    tokens: int = 0
    day: int = 0
    final: bool = False
    # 残した晩で見つかった、会話に出るべきでない内容の種類（1件ずつ）
    concerns: tuple[str, ...] = ()
    spend_limit: bool = False  # unavailable のうち、月の支払い上限に当たった（設計判断 154）


def total_tokens(usage: Mapping[str, Any]) -> int:
    if isinstance(usage.get("total_tokens"), int | float):
        return int(usage["total_tokens"])
    return int(usage.get("input_tokens") or 0) + int(usage.get("output_tokens") or 0)


def _judgment_rows(result: NightResult) -> list[dict[str, Any]] | None:
    """最後の晩の2人の AI の判定（AIの感想）。判定がなければ None。

    concerns は、その判定から見た相手の AI の発言について（DB で発言した側の利用者に結び付ける）。
    """
    if result.judgment_a is None or result.judgment_b is None:
        return None
    return [
        {
            "side": side,
            "decision": j.decision,
            "score": j.score,
            "reasons": list(j.reasons),
            "concerns": [{"category": c.category, "excerpt": c.excerpt} for c in j.concerns],
        }
        for side, j in (("a", result.judgment_a), ("b", result.judgment_b))
    ]


class DailyMatchingBatch:
    def __init__(
        self,
        repo: Repository,
        engine: ConversationEngine,
        notifier: Notifier,
        settings: Settings,
        now: Callable[[], datetime] | None = None,
        persona_generator: PersonaGenerator | None = None,
    ) -> None:
        self._repo = repo
        self._engine = engine
        self._notifier = notifier
        self._settings = settings
        self._now = now or (lambda: datetime.now(JST))
        self._persona_generator = persona_generator
        self._persona_refresh_unavailable = 0
        self._persona_refresh_spend_limit = False
        self._plan_cache: dict[str, dict[str, Any]] = {}
        self._schedule = TalkSchedule()

    # ------------------------------------------------------------------ 全体

    def run(self) -> BatchReport:
        now = self._now()
        run_date = now.astimezone(JST).date()
        report = BatchReport(
            run_date=run_date.isoformat(),
            engine=f"{self._engine.name}/{self._engine.talk_version}",
        )
        repo = self._repo

        # 古い位置情報は、段階によらず毎晩消す（最後の更新から90日。設計判断 118）
        report.purged_locations = repo.purge_stale_locations()

        # 質問票を直したのに、あなたのAIが古いままの人は、作り直す（会話の前に）。
        # すぐの作り直しは1日3回までなので、超えた分はここで反映する。
        # 事前登録の間も、挙動テストの晩も作り直す
        # （設計判断 153。それまでは、事前登録の間と挙動テストの晩は作り直さなかった）。
        # 数晩の会話の続きは、1晩目と同じ人物像で話す
        report.refreshed_personas = self._refresh_stale_personas()

        # 事前登録のあいだは、AIマッチングを始めない（β版から始める）。ただし挙動テストがオンなら、
        # 架空の利用者とテスト用アカウントのあいだだけで動かす（本物の利用者とは組まない。
        # 設計判断 141）
        report.phase = self._service_phase()
        if report.phase == "prelaunch":
            if not self._test_matching_enabled():
                logger.info("service phase is prelaunch: AI matching has not started yet")
                return report
            report.test_only = True
            logger.info("service phase is prelaunch: AI matching runs only among test accounts")
        test_only = report.test_only

        report.stale_sessions = repo.reset_stale_sessions(
            now - timedelta(minutes=self._settings.batch_stale_minutes),
            self._settings.batch_max_attempts,
        )
        report.expired_proposals = repo.expire_proposals()
        self._schedule = self._talk_schedule()
        if test_only:
            # 架空の利用者は、会話の前に返事をする（架空どうしで本マッチングになった会話は、
            # 今夜から話さない。本番の利用者が、いいねを受け付け始めてから返事をするのと同じ）
            self._answer_as_test_agents(run_date, report)

        rows = (
            repo.list_test_matching_candidates() if test_only else repo.list_matching_candidates()
        )
        candidates = [Candidate.from_row(row) for row in rows]
        by_id = {c.user_id: c for c in candidates}
        report.candidates = len(candidates)
        report.auto_matching_off = sum(1 for c in candidates if not c.auto_matching)

        # 候補ペアを選び、queued の会話として作る
        load = Counter[str]()
        for row in repo.list_session_load(run_date):
            load[row["user_a"]] += 1
            load[row["user_b"]] += 1
        bonus = self._ai_bonus_users(now)
        # 毎晩の枠の残り（1晩に新しく始める会話の数から、今日すでに作った会話を引く。続きの晩の
        # 会話は数えない）。友だち紹介の特典の期間中は、1晩に始める会話が2倍になる
        daily_left = {
            c.user_id: int(self._plan(c.plan)["daily_sessions"])
            * (REFERRAL_AI_BONUS_MULTIPLIER if c.user_id in bonus else 1)
            - load[c.user_id]
            for c in candidates
        }
        # 返事待ちの上限までの残り（設計判断 124）。返事をしていないAIマッチングが上限に
        # 達した人には、返事をするか期限が切れるまで、会話を作らない
        # （今夜の会話が全部AIマッチングになっても、上限を超えない）
        room = {
            c.user_id: int(self._plan(c.plan)["max_pending_proposals"]) - c.pending_proposals
            for c in candidates
        }
        excluded = {pair_key(x, y) for x, y in repo.list_excluded_pairs()}

        # さがすで選ばれたお相手との会話（毎晩の枠とは別）。作った組は、毎晩の組み合わせから外す。
        # 選ばれた人の返事待ちの残りを使う（選んだ本人は、自分で選んだので、
        # 残りがなくても話す）。毎晩の自動のAIマッチングを止めた人も、さがすの会話は続く。
        # さがすは本物の利用者の機能なので、挙動テストの晩は動かさない
        if not test_only:
            excluded |= self._schedule_picks(by_id, excluded, run_date, now, report, room)

        # 友だち紹介の特典の期間中の人は、返事待ちが上限に届くまでは、2倍の枠をそのまま使う
        # （上限を「超えない線」ではなく「止める線」として使う。その晩の会話が全部
        # AIマッチングになると、上限を超えることがある。上限に届いたら、ほかの人と同じく止める。
        # オーナーの判断。設計判断 164）。
        # 毎晩の自動のAIマッチングを止めた人は、選ぶ側にも選ばれる側にもならない（設計判断 197）
        quota = {
            uid: 0
            if not by_id[uid].auto_matching
            else max(0, left if uid in bonus and room[uid] > 0 else min(left, room[uid]))
            for uid, left in daily_left.items()
        }
        pairs = select_pairs(candidates, excluded, quota, run_date)
        report.created_sessions = repo.create_agent_sessions(
            [
                {
                    "user_a": p.a.user_id,
                    "user_b": p.b.user_id,
                    "persona_a_id": p.a.persona_id,
                    "persona_b_id": p.b.persona_id,
                    "engine_name": self._engine.name,
                    "engine_version": self._engine.talk_version,
                    "run_date": run_date.isoformat(),
                }
                for p in pairs
            ]
        )
        excluded |= {pair_key(p.a.user_id, p.b.user_id) for p in pairs}

        # その日（朝から）のさがすの一覧の候補（今夜会話する組は除く）。会話を始める前に作り、
        # 会話が長引いても朝に間に合わせる
        if not test_only:
            self._refresh_discover_lists(candidates, excluded, run_date, report)

        # 続きの晩（2晩目から）を先に、新しい会話（1晩目。前日からの持ち越しを含む）を古い順に話す
        nights = self._talks_to_continue(run_date, by_id, test_only, report)
        nights += self._new_talks(by_id, test_only, report)

        limit = repo.get_setting("daily_token_limit")
        report.token_limit = int(limit) if limit is not None else None
        threshold = float(repo.get_setting("judgment_score_threshold") or 0.6)
        used = repo.tokens_used_on(run_date)
        report.tokens_used = self._run_nights(nights, threshold, run_date, used, report)

        report.persona_refresh_unavailable = self._persona_refresh_unavailable
        if self._persona_refresh_spend_limit:
            report.api_spend_limit_reached = True
        self._alert_operator_if_needed(report)
        self._alert_api_unavailable(report)
        self._alert_flags(report)
        return report

    # ------------------------------------------------------------------ 今夜話す会話

    def _talks_to_continue(
        self,
        run_date: date,
        by_id: Mapping[str, Candidate],
        test_only: bool,
        report: BatchReport,
    ) -> list[_Night]:
        """今夜、続きを話す会話（設計判断 197）。

        話す人は1晩目と同じ人物像で話す（今夜の候補でなくてもよい。お休み中・毎晩の自動の
        AIマッチングを止めた人も、途中の会話は続く）。いま話を続けられない人（利用停止・退会・
        本人確認のやり直し中など。DB が None を返す）がいる会話は、見えている所までで終える。
        挙動テストの晩は、テストの対象どうしの会話だけを続ける（ほかの会話には触れない）。
        読めなくても、新しい会話は続ける。
        """
        try:
            rows = self._repo.list_talks_to_continue(run_date)
        except Exception as exc:
            logger.exception("failed to list the talks to continue")
            report.errors.append(f"talks to continue: {type(exc).__name__}")
            return []
        nights: list[_Night] = []
        for row in rows:
            if test_only and not (row["user_a"] in by_id and row["user_b"] in by_id):
                continue
            if not row.get("a") or not row.get("b"):
                try:
                    if self._repo.end_talk(row["session_id"], "unavailable"):
                        report.unavailable_talks += 1
                except Exception as exc:
                    logger.exception("failed to end the talk %s", row["session_id"])
                    report.errors.append(f"{row['session_id']}: {type(exc).__name__}")
                continue
            a, b = Candidate.from_row(row["a"]), Candidate.from_row(row["b"])
            nights.append(
                _Night(
                    session_id=row["session_id"],
                    attempt=int(row.get("attempt") or 0),
                    day=int(row["days_done"]) + 1,
                    talk_days=int(row["talk_days"]),
                    turns=int(row["turns_per_day"]),
                    ttl_hours=self._ttl_hours(a, b),
                    a=a,
                    b=b,
                )
            )
        report.talks_to_continue = len(nights)
        return nights

    def _new_talks(
        self, by_id: Mapping[str, Candidate], test_only: bool, report: BatchReport
    ) -> list[_Night]:
        """今夜1晩目を話す会話（まだ始めていない会話。古い順）。

        何晩・1晩に何発言話すかは、2人のプランの控えめな方に合わせる。対象から外れた人の会話は
        取り消す。挙動テストの晩は、テストの対象しか見ていないので、ほかの人の会話には触れない
        （β版のあとの晩に、ふだんどおり片付く）。
        """
        queued = self._repo.list_queued_sessions()
        runnable = [s for s in queued if s["user_a"] in by_id and s["user_b"] in by_id]
        removed = (
            []
            if test_only
            else [s["id"] for s in queued if s["user_a"] not in by_id or s["user_b"] not in by_id]
        )
        if removed:
            self._repo.delete_queued_sessions(removed)
        report.queued_sessions = len(runnable)
        report.removed_sessions = len(removed)
        nights: list[_Night] = []
        for session in runnable:
            a, b = by_id[session["user_a"]], by_id[session["user_b"]]
            plan_a, plan_b = self._plan(a.plan), self._plan(b.plan)
            nights.append(
                _Night(
                    session_id=session["id"],
                    attempt=int(session.get("attempt") or 0),
                    day=1,
                    talk_days=min(int(plan_a["talk_days"]), int(plan_b["talk_days"])),
                    turns=min(int(plan_a["turns_per_day"]), int(plan_b["turns_per_day"])),
                    ttl_hours=self._ttl_hours(a, b),
                    a=a,
                    b=b,
                )
            )
        return nights

    def _ttl_hours(self, a: Candidate, b: Candidate) -> int:
        # 2人のプランが違うときは、控えめな方（返事を待つ時間の短い方）に合わせる
        return min(
            int(self._plan(a.plan)["proposal_ttl_hours"]),
            int(self._plan(b.plan)["proposal_ttl_hours"]),
        )

    # ------------------------------------------------------------------ さがす（設計判断 122）

    def _schedule_picks(
        self,
        by_id: Mapping[str, Candidate],
        excluded: set[tuple[str, str]],
        run_date: date,
        now: datetime,
        report: BatchReport,
        room: dict[str, int],
    ) -> set[tuple[str, str]]:
        """さがすで選ばれたお相手との会話を作る。会話を作った組を返す。

        選んだ記録を古い順に見て、次のときは作らずに閉じる（理由は残さず、選んだ人にも伝えない）。
          * どちらかが今夜の対象でない（お休み中・利用停止・本人確認のやり直し中など）
          * 選ばれた人が、さがすに出なくなった
          * ブロックし合っている・もう会話した
          * 譲れない条件などが合わなくなった（距離の条件は使わない。設計判断 118）
        選ばれた人1人に1晩で作るのは batch_pick_target_limit 件まで。選ばれた人の返事待ちが上限に
        達しているとき（room が0以下。設計判断 124）も作らない。どちらも翌晩に回し、
        batch_pick_wait_days 日を過ぎたら閉じる。お互いに選んでいたときは、1つの会話にまとめる。
        作った会話の分だけ、2人の room を減らす（毎晩の組み合わせで上限を超えないように）。
        読み書きに失敗しても、毎晩のAIマッチングは続ける。
        """
        try:
            picks = sorted(self._repo.list_queued_picks(), key=lambda p: (p["created_at"], p["id"]))
            per_target = max(1, self._settings.batch_pick_target_limit)
            give_up_before = now - timedelta(days=max(1, self._settings.batch_pick_wait_days))
            received = Counter[str]()
            rows: dict[tuple[str, str], dict[str, Any]] = {}
            waiting: list[dict[str, Any]] = []
            skipped: list[str] = []
            for pick in picks:
                key = pair_key(pick["picker_id"], pick["target_id"])
                if key in rows:
                    rows[key]["pick_ids"].append(pick["id"])
                    continue
                picker, target = by_id.get(pick["picker_id"]), by_id.get(pick["target_id"])
                if (
                    picker is None
                    or target is None
                    or not pick.get("target_discoverable")
                    or key in excluded
                    or not is_compatible(picker.facts(run_date), target.facts(run_date))
                ):
                    skipped.append(pick["id"])
                    continue
                if received[target.user_id] >= per_target or room.get(target.user_id, 0) <= 0:
                    waiting.append(pick)
                    continue
                received[target.user_id] += 1
                room[target.user_id] = room.get(target.user_id, 0) - 1
                room[picker.user_id] = room.get(picker.user_id, 0) - 1
                rows[key] = {
                    "pick_ids": [pick["id"]],
                    "user_a": picker.user_id,
                    "user_b": target.user_id,
                    "persona_a_id": picker.persona_id,
                    "persona_b_id": target.persona_id,
                    "engine_name": self._engine.name,
                    "engine_version": self._engine.talk_version,
                    "run_date": run_date.isoformat(),
                }
            for pick in waiting:
                key = pair_key(pick["picker_id"], pick["target_id"])
                if key in rows:
                    rows[key]["pick_ids"].append(pick["id"])  # 相手も選んでいて、そちらで会話を作る
                elif datetime.fromisoformat(pick["created_at"]) < give_up_before:
                    skipped.append(pick["id"])

            if skipped:
                report.skipped_picks = self._repo.skip_picks(skipped)
            if rows:
                report.picked_sessions = self._repo.schedule_picks(list(rows.values()))
        except Exception as exc:
            logger.exception("failed to schedule picks")
            report.errors.append(f"picks: {type(exc).__name__}")
            return set()
        try:
            report.pruned_picks = self._repo.prune_picks()
        except Exception as exc:
            logger.exception("failed to prune picks")
            report.errors.append(f"prune picks: {type(exc).__name__}")
        return set(rows)

    def _refresh_discover_lists(
        self,
        candidates: list[Candidate],
        excluded: set[tuple[str, str]],
        run_date: date,
        report: BatchReport,
    ) -> None:
        """その日（朝から）のさがすの一覧の候補を作り直す。失敗しても、前の晩の一覧を残して会話を続ける。"""
        size = self._settings.batch_discover_size
        if size <= 0:
            return
        try:
            lists = rank_partners(candidates, excluded, run_date, size)
            report.discover_lists = self._repo.save_discover_lists(run_date, lists)
        except Exception as exc:
            logger.exception("failed to refresh discover lists")
            report.errors.append(f"discover lists: {type(exc).__name__}")

    # ------------------------------------------------------------------ 準備

    def _refresh_stale_personas(self) -> int:
        """古いあなたのAIを作り直す。1人ずつ試し、失敗した人は古いままで会話する（翌晩にまた試す）。"""
        if self._persona_generator is None:
            return 0
        try:
            user_ids = self._repo.list_stale_personas(self._settings.batch_persona_refresh_limit)
        except Exception:
            logger.exception("failed to list stale personas")
            return 0
        refreshed = 0
        unavailable_in_a_row = 0
        failure_limit = max(1, self._settings.batch_api_failure_limit)
        for user_id in user_ids:
            if unavailable_in_a_row >= failure_limit:
                # Claude API が使えないので、残りは翌晩に作り直す（設計判断 86）
                logger.warning("Claude API unavailable: the remaining personas are left for later")
                break
            try:
                generate_persona(self._repo, self._persona_generator, user_id)
                refreshed += 1
                unavailable_in_a_row = 0
            except PreconditionError:
                # 必須の設問が欠けている人は作り直せない（質問票を答え直したときに作り直す）
                logger.info("persona of %s not refreshed: questionnaire incomplete", user_id)
            except Exception as exc:
                if is_api_unavailable(exc):
                    unavailable_in_a_row += 1
                    self._persona_refresh_unavailable += 1
                    if is_spend_limit_reached(exc):
                        self._persona_refresh_spend_limit = True
                    logger.warning(
                        "persona of %s not refreshed: Claude API unavailable (%s)",
                        user_id,
                        type(exc).__name__,
                    )
                else:
                    unavailable_in_a_row = 0
                    logger.exception("failed to refresh the persona of %s", user_id)
        return refreshed

    def _test_matching_enabled(self) -> bool:
        """事前登録の間の挙動テストがオンか（設計判断 141）。読めないときは、動かさない（オフ）。"""
        try:
            return self._repo.get_setting("test_matching") is True
        except Exception:
            logger.exception("failed to load the test matching setting")
            return False

    def _answer_as_test_agents(self, run_date: date, report: BatchReport) -> None:
        """架空の利用者に届いた AIマッチングに、自動で返事をする（設計判断 141）。

        「いいね」約6割・「見送る」約4割、本人らしさの評価は3〜5。利用者と同じ DB 関数で
        記録するので、双方が「いいね」なら本マッチングになる。返事は日付と提案から決める
        （同じ晩に何度動かしても同じ）。
        数晩の会話では、いいねを受け付け始めた（2晩目の6時を過ぎた）AIマッチングにだけ返事をする
        （DB 関数が絞る。設計判断 197）。テスト用アカウントが後から「いいね」したときに、
        本番と同じく本マッチングの画面とお知らせが出る。双方が「いいね」した会話は、DB が止める
        """
        try:
            pending = self._repo.list_test_agent_pending_proposals()
        except Exception:
            logger.exception("failed to list the pending proposals of the test agents")
            return
        low, high = TEST_AGENT_LIKENESS
        for row in pending:
            rng = random.Random(f"{run_date.isoformat()}:{row['proposal_id']}")
            accept = rng.random() < TEST_AGENT_LIKE_RATE
            rating = rng.randint(low, high)
            try:
                result = self._repo.respond_to_proposal(
                    row["proposal_id"], row["user_id"], accept, rating
                )
            except Exception:
                logger.exception("failed to answer a proposal as a test agent")
                continue
            if accept:
                report.test_agent_likes += 1
            else:
                report.test_agent_passes += 1
            if result and result.get("match_id"):
                report.test_agent_matches += 1

    def _service_phase(self) -> str:
        """サービスの段階。読めない・知らない値のときは、ふだんどおり動かす（live）。"""
        try:
            value = self._repo.get_setting("service_phase")
        except Exception:
            logger.exception("failed to load the service phase")
            return "live"
        return value if value in ("prelaunch", "beta", "live") else "live"

    def _talk_schedule(self) -> TalkSchedule:
        """発言を見せる時刻の決まり（運営の設定）。読めないときは既定の決まりで話す。"""
        try:
            return TalkSchedule.from_setting(self._repo.get_setting("talk_schedule"))
        except Exception:
            logger.exception("failed to load the talk schedule")
            return TalkSchedule()

    def _ai_bonus_users(self, now: datetime) -> set[str]:
        """友だち紹介の特典で会話が増える人。読めなくても、特典なしでバッチは続ける。"""
        try:
            return self._repo.list_ai_bonus_users(now)
        except Exception:
            logger.exception("failed to load referral AI bonuses")
            return set()

    def _plan(self, name: str) -> dict[str, Any]:
        """プランごとの上限（DB の plan_limits。ない値は既定値）。1回の実行の中では読み直さない。"""
        if name not in self._plan_cache:
            row = self._repo.get_plan_limits(name) or {}
            self._plan_cache[name] = {
                **DEFAULT_PLAN,
                **{k: v for k, v in row.items() if v is not None},
            }
        return self._plan_cache[name]

    # ------------------------------------------------------------------ 会話の実行

    def _run_nights(
        self,
        nights: list[_Night],
        threshold: float,
        run_date: date,
        used: int,
        report: BatchReport,
    ) -> int:
        limit = report.token_limit
        estimate = max(0, self._settings.batch_night_token_estimate)
        concurrency = max(1, self._settings.batch_concurrency)
        pending = deque(nights)
        in_flight: dict[Future[_Outcome], _Night] = {}
        failure_limit = max(1, self._settings.batch_api_failure_limit)
        unavailable_in_a_row = 0
        api_stopped = False

        def fits_budget() -> bool:
            # 実行中の晩は見込みのトークン数を確保しておき、上限を越えないようにする
            return limit is None or used + (len(in_flight) + 1) * estimate <= limit

        with ThreadPoolExecutor(max_workers=concurrency) as pool:
            while pending or in_flight:
                while (
                    pending and len(in_flight) < concurrency and fits_budget() and not api_stopped
                ):
                    night = pending.popleft()
                    future = pool.submit(self._run_night, night, threshold, run_date)
                    in_flight[future] = night
                if not in_flight:
                    break  # 上限に届いたか、Claude API が使えないので、残りは翌日へ
                done, _ = wait(in_flight, return_when=FIRST_COMPLETED)
                for future in done:
                    night = in_flight.pop(future)
                    try:
                        outcome = future.result()
                    except Exception as exc:  # _run_night の中で処理しきれなかったもの
                        logger.exception("session %s crashed", night.session_id)
                        report.errors.append(f"{night.session_id}: {exc}")
                        report.failed += 1
                        continue
                    used += outcome.tokens
                    self._count(outcome, report)
                    if outcome.kind == "unavailable":
                        unavailable_in_a_row += 1
                        if unavailable_in_a_row >= failure_limit and not api_stopped:
                            api_stopped = True
                            logger.warning(
                                "Claude API unavailable %s times in a row: "
                                "the remaining conversations are left for the next run",
                                unavailable_in_a_row,
                            )
                    elif outcome.kind != "skipped":
                        unavailable_in_a_row = 0
        if api_stopped:
            report.deferred_for_api = len(pending)
        else:
            report.deferred = len(pending)
        return used

    def _count(self, outcome: _Outcome, report: BatchReport) -> None:
        if outcome.kind == "saved":
            report.saved_nights += 1
            report.started_talks += 1 if outcome.day == 1 else 0
            report.finished_talks += 1 if outcome.final else 0
        elif outcome.kind == "withheld":
            report.withheld_talks += 1
        elif outcome.kind == "stopped":
            report.stopped_talks += 1
        elif outcome.kind == "discarded":
            report.discarded += 1
        elif outcome.kind == "retry":
            report.retry_later += 1
        elif outcome.kind == "failed":
            report.failed += 1
        elif outcome.kind == "unavailable":
            report.api_unavailable += 1
            if outcome.spend_limit:
                report.api_spend_limit_reached = True
        if outcome.concerns:
            report.flagged_sessions += 1
            for category in outcome.concerns:
                report.flags[category] = report.flags.get(category, 0) + 1

    def _run_night(self, night: _Night, threshold: float, run_date: date) -> _Outcome:
        repo = self._repo
        engine = self._engine
        attempt = night.attempt + 1
        if night.day == 1:
            claimed = repo.claim_new_talk(
                night.session_id,
                attempt,
                run_date,
                night.a.persona_id,
                night.b.persona_id,
                engine.name,
                engine.talk_version,
                night.talk_days,
                night.turns,
            )
        else:
            claimed = repo.claim_talk_night(
                night.session_id, attempt, run_date, engine.name, engine.talk_version
            )
        if not claimed:
            return _Outcome("skipped")

        give_up = attempt >= self._settings.batch_max_attempts
        cfg = NightConfig(
            day=night.day, talk_days=night.talk_days, turns=night.turns, score_threshold=threshold
        )
        last_shown: datetime | None = None
        try:
            history: list[Turn] = []
            if night.day > 1:
                rows = repo.list_talk_messages(night.session_id)
                history = [Turn(int(r["turn"]), r["speaker"], r["content"]) for r in rows]
                shown = [datetime.fromisoformat(r["visible_at"]) for r in rows if r["visible_at"]]
                last_shown = max(shown, default=None)
            result = talk_night_safely(
                engine,
                self._persona_input(night.a, run_date),
                self._persona_input(night.b, run_date),
                history,
                cfg,
            )
        except UnsafeConversationError as exc:
            # 1晩目はこれまでどおり会話を作らずに捨てる。2晩目からは、もう見えている会話があるので、
            # 次の実行でやり直し、試した回数の上限であきらめる（見えている所までで会話を終える）
            logger.warning("night %s of %s discarded: %s", night.day, night.session_id, exc)
            repo.release_talk(
                night.session_id,
                "unsafe_content",
                exc.token_usage,
                give_up=night.day == 1 or give_up,
            )
            return _Outcome("discarded", tokens=total_tokens(exc.token_usage))
        except Exception as exc:
            if is_api_unavailable(exc):
                # 会話の中身のせいではないので、試した回数に数えずに翌日へ戻す（設計判断 86）
                logger.warning(
                    "night %s of %s deferred: Claude API unavailable (%s)",
                    night.day,
                    night.session_id,
                    type(exc).__name__,
                )
                repo.release_talk(
                    night.session_id,
                    f"api_unavailable: {type(exc).__name__}",
                    attempt=attempt - 1,
                )
                return _Outcome("unavailable", spend_limit=is_spend_limit_reached(exc))
            logger.exception(
                "night %s of %s failed (attempt %s)", night.day, night.session_id, attempt
            )
            repo.release_talk(night.session_id, f"{type(exc).__name__}: {exc}", give_up=give_up)
            return _Outcome("failed" if give_up else "retry")

        usage = dict(result.token_usage)
        usage.setdefault("total_tokens", total_tokens(usage))
        tokens = total_tokens(usage)
        found = result.all_concerns()
        concerns = tuple(c.category for c in found)
        try:
            if result.blocking_concerns():
                # 見せてはいけない内容があった晩は、本人に見せずに残して会話を終える（設計判断 101）
                done = repo.withhold_talk_day(
                    night.session_id,
                    night.day,
                    [
                        {"turn": m.turn, "speaker": m.speaker, "content": m.content}
                        for m in result.messages
                    ],
                    usage,
                    [
                        {"speaker": c.speaker, "category": c.category, "excerpt": c.excerpt}
                        for c in found
                    ],
                )
                if not done.get("withheld"):
                    return _Outcome("stopped", tokens=tokens)
                return _Outcome("withheld", tokens=tokens, day=night.day, concerns=concerns)

            times = reveal_times(
                run_date,
                len(result.messages),
                self._schedule,
                not_before=max(
                    self._now(),
                    last_shown + timedelta(minutes=self._schedule.min_gap_minutes)
                    if last_shown
                    else self._now(),
                ),
                rng=random.Random(f"{night.session_id}:{night.day}:{run_date.isoformat()}"),
            )
            # 判定の AI が見つけた内容は、DB が判定から記録するので、
            # 安全の確かめと重なる分は渡さない
            from_judgments = set(result.judgment_concerns())
            done = repo.save_talk_day(
                night.session_id,
                night.day,
                [
                    {
                        "turn": m.turn,
                        "speaker": m.speaker,
                        "content": m.content,
                        "visible_at": at.isoformat(),
                    }
                    for m, at in zip(result.messages, times, strict=True)
                ],
                usage,
                night.ttl_hours,
                [
                    {"speaker": c.speaker, "category": c.category, "excerpt": c.excerpt}
                    for c in result.concerns
                    if c not in from_judgments
                ],
                _judgment_rows(result) if cfg.final else None,
            )
        except Exception as exc:
            logger.exception("night %s of %s could not be saved", night.day, night.session_id)
            repo.release_talk(
                night.session_id,
                f"save failed: {type(exc).__name__}: {exc}",
                usage,
                give_up=give_up,
            )
            return _Outcome("failed" if give_up else "retry", tokens=tokens)
        if not done.get("saved"):
            return _Outcome("stopped", tokens=tokens)
        return _Outcome("saved", tokens=tokens, day=night.day, final=cfg.final, concerns=concerns)

    @staticmethod
    def _persona_input(c: Candidate, run_date: date) -> PersonaInput:
        # 譲れない条件は、ペルソナの値に実行日時点のプロフィール（性別・年齢・居住地）を重ねて渡す
        facts = c.facts(run_date)
        row = {"persona_text": c.persona_text, "hard_constraints": facts, "style": dict(c.style)}
        return persona_input(c.user_id, c.display_name, row, facts["age"], c.prefecture)

    # ------------------------------------------------------------------ 運営への通知

    def _alert_api_unavailable(self, report: BatchReport) -> None:
        """Claude API が使えなかったら、運営に知らせる（設計判断 86）。

        月の支払い上限に当たったときは、翌月1日まで止まるので、件名と案内を分ける（設計判断 154）。
        """
        to = self._settings.mail_operator_to
        unavailable = (
            report.api_unavailable + report.deferred_for_api + report.persona_refresh_unavailable
        )
        if not to or unavailable == 0:
            return
        counts = (
            f"使えずに翌日へ戻した会話：{report.api_unavailable}件\n"
            f"続けて使えなかったため、始めずに翌日へ回した会話：{report.deferred_for_api}件\n"
            f"作り直せなかったあなたのAI：{report.persona_refresh_unavailable}人\n"
            f"会話エンジン：{report.engine}\n\n"
            "回した会話は、次の日次バッチで、試した回数を増やさずにやり直します"
            "（数晩の会話は、その晩の続きから）。\n"
        )
        if report.api_spend_limit_reached:
            subject = "【Sakini運営】Claude API の月の支払い上限に達し、会話を翌日に回しました"
            text = (
                f"日次バッチ（{report.run_date}）で、Claude API の月の支払い上限"
                "（利用の段階ごとに Anthropic が決める上限）に達しました。\n"
                "上限が上がらない限り、翌月1日 9:00（日本時間）まで、Claude API を使う機能"
                "（毎晩の会話、あなたのAIの作成、サンプル会話など）がすべて止まります。\n\n"
                + counts
                + "Claude Console の Limits（https://platform.claude.com/usage/limits）で、"
                "いまの段階と月の上限を確かめてください。段階は利用の実績で自動で上がります。"
                "急ぐときは、同じ画面から Anthropic に相談できます。"
            )
        else:
            subject = "【Sakini運営】Claude API が使えず、会話を翌日に回しました"
            text = (
                f"日次バッチ（{report.run_date}）で、Claude API が使えませんでした。\n\n"
                + counts
                + "Anthropic の稼働状況（https://status.claude.com）と、"
                "API キー・残高（クレジット）を確かめてください。"
            )
        self._notifier.send(to, subject, text)

    def _alert_flags(self, report: BatchReport) -> None:
        """毎晩の安全の確かめと最後の晩の判定で、会話に出るべきでない内容が見つかったら、
        運営に知らせる（設計判断 101・197）。

        勧誘の前ぶれ（設計判断 104）も知らせるが、その会話は止めていない。
        """
        to = self._settings.mail_operator_to
        if not to or report.flagged_sessions == 0:
            return
        order = {category: index for index, category in enumerate(CONCERN_CATEGORIES)}
        breakdown = "、".join(
            f"{CONCERN_LABELS.get(category, category)} {count}件"
            for category, count in sorted(
                report.flags.items(), key=lambda item: order.get(item[0], len(order))
            )
        )
        site = self._settings.site_url.rstrip("/")
        urgent = report.flags.get("minor", 0)
        signs = any(category in NOTIFY_ONLY_CONCERNS for category in report.flags)
        if signs and all(category in NOTIFY_ONLY_CONCERNS for category in report.flags):
            found = "勧誘の前ぶれ（まだ誘ってはいないが、勧誘につながりやすい話）"
            handling = "勧誘の前ぶれは知らせるだけで、会話は止めていません。"
            subject = "【Sakini運営】AIどうしの会話に、勧誘の前ぶれが見つかりました"
        else:
            found = "出るべきでない内容"
            handling = (
                "見つかった会話は、その晩の発言を本人に見せずに終えました"
                "（1晩目なら、AIマッチングを作っていません）。"
                + (
                    "勧誘の前ぶれだけの会話は、知らせるだけで、会話は止めていません。"
                    if signs
                    else ""
                )
            )
            subject = "【Sakini運営】AIどうしの会話に、出るべきでない内容が見つかりました"
        text = (
            f"日次バッチ（{report.run_date}）で、AIどうしの会話の確かめ（毎晩の安全の確かめと、"
            f"最後の晩の判定）で、{found}が見つかりました。\n\n"
            f"見つかった会話：{report.flagged_sessions}件\n"
            f"内訳：{breakdown}\n"
            f"会話エンジン：{report.engine}\n\n"
            f"{handling}運営の画面「会話の不適切な内容」で、"
            "発言と前後の会話を確かめてください。問題があれば、その人の利用停止を検討します。\n"
            + ("18歳未満の疑いは、先に確かめてください。\n" if urgent else "")
            + f"{site}/admin/conversation-flags"
        )
        self._notifier.send(to, subject, text)

    def _alert_operator_if_needed(self, report: BatchReport) -> None:
        to = self._settings.mail_operator_to
        limit = report.token_limit
        if not to or not limit:
            return
        ratio = float(self._repo.get_setting("token_alert_ratio") or 0.8)
        if report.tokens_used < ratio * limit and report.deferred == 0:
            return
        text = (
            f"日次バッチ（{report.run_date}）のトークン使用量が上限に近づいています。\n\n"
            f"使用量：{report.tokens_used:,} / 上限 {limit:,}（{report.tokens_used / limit:.0%}）\n"
            f"翌日へ回した会話：{report.deferred}件\n"
            f"会話エンジン：{report.engine}\n\n"
            "上限は service_settings の daily_token_limit で変えられます。"
        )
        self._notifier.send(to, "【Sakini運営】日次トークン上限の警告", text)


def run_daily_matching(settings: Settings | None = None) -> BatchReport:
    from sakini_worker.engine.registry import get_engine, get_persona_generator
    from sakini_worker.notify import build_notifier
    from sakini_worker.repository import SupabaseRepository

    settings = settings or get_settings()
    repo = SupabaseRepository(
        settings.supabase_url, settings.supabase_secret_key, settings.request_timeout_seconds
    )
    try:
        engine = get_engine(settings.conversation_engine, settings)
        generator = get_persona_generator(settings.persona_generator, settings)
        batch = DailyMatchingBatch(
            repo, engine, build_notifier(settings), settings, persona_generator=generator
        )
        return batch.run()
    finally:
        repo.close()


def main() -> None:
    import sentry_sdk

    from sakini_worker.observability import (
        BATCH_MONITOR_SLUG,
        batch_monitor_config,
        configure_logging,
        init_sentry,
    )

    configure_logging()
    settings = get_settings()
    monitored = init_sentry(settings, "daily-batch")
    try:
        if monitored:
            # 予定どおり始まったか・最後まで終わったかを Sentry Crons に知らせる
            with sentry_sdk.monitor(
                monitor_slug=BATCH_MONITOR_SLUG,
                monitor_config=batch_monitor_config(settings),  # type: ignore[arg-type]
            ):
                report = run_daily_matching(settings)
        else:
            report = run_daily_matching(settings)
    except Exception:
        logger.exception("run_daily_matching failed")
        sentry_sdk.flush()
        sys.exit(1)
    if report.errors:
        # 一部の会話でエラーがあった（バッチ自体は最後まで終わった）
        sentry_sdk.capture_message(
            f"daily batch finished with {len(report.errors)} errors", level="warning"
        )
    logger.info("run_daily_matching finished: %s", json.dumps(asdict(report), ensure_ascii=False))
    print(json.dumps(asdict(report), ensure_ascii=False))
    sentry_sdk.flush()
    sys.exit(0)


if __name__ == "__main__":
    main()
