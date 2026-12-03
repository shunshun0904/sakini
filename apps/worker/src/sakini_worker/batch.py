"""日次バッチ run_daily_matching（EventBridge Scheduler が毎晩 ECS のタスクとして起動する）。

  python -m sakini_worker.batch

設計書「マッチング処理フロー」の順に進める。
  1. 期限切れの提案を閉じる
  2. 対象者を抽出（提供エリア内で、年齢確認済みの利用中の利用者。DB 関数 list_matching_candidates）
  3. 候補ペアを選定（双方向の条件、ブロックと過去のペアを除外、1人K件まで。matching.select_pairs）
  4. AI（エージェント）同士が会話（最大Tターン）。日次のトークン上限に届きそうなら残りは翌日へ回す
  5. 連絡先が含まれていた会話は破棄する
  6. 双方 OK なら両者に提案を作り、メールで知らせる

さがす（設計判断 122）：3. の前に、本人が選んだお相手との会話を作り
（毎晩の枠とは別。距離の条件は使わない）、3. の後に、翌日の一覧の候補を作り直す
（matching.rank_partners）。

途中で止まっても、完了済みのペアを二重に実行しない（ペアの一意制約と status で判定）。
失敗した会話は queued に戻して翌日以降にもう一度試し、BATCH_MAX_ATTEMPTS 回で諦める。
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
from sakini_worker.engine import ConversationEngine, EngineConfig, PersonaInput, SessionResult
from sakini_worker.engine.base import CONCERN_CATEGORIES, CONCERN_LABELS, NOTIFY_ONLY_CONCERNS
from sakini_worker.llm_errors import is_api_unavailable, is_spend_limit_reached
from sakini_worker.matching import Candidate, pair_key, rank_partners, select_pairs
from sakini_worker.notify import Notifier
from sakini_worker.persona import PersonaGenerator
from sakini_worker.push import PushMessage, PushSender
from sakini_worker.repository import Repository
from sakini_worker.services import (
    PreconditionError,
    UnsafeConversationError,
    generate_persona,
    persona_input,
    run_session_safely,
)

logger = logging.getLogger("sakini_worker.batch")

JST = ZoneInfo("Asia/Tokyo")
DEFAULT_PLAN = {
    "daily_sessions": 3,
    "max_turns": 12,
    "proposal_ttl_hours": 72,
    "max_pending_proposals": 5,
}
# 友だち紹介の特典（女性）：期間中は毎晩のAIの会話が2倍（設計判断 164。共有の
# REFERRAL_AI_BONUS_MULTIPLIER と合わせる。期間の日数は DB が決める）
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
    created_sessions: int = 0
    # さがす（設計判断 122）：選ばれたお相手との会話を作った数・作れずに閉じた選んだ記録・
    # 済んでから30日たって消した選んだ記録・一覧の候補を作り直した人数
    picked_sessions: int = 0
    skipped_picks: int = 0
    pruned_picks: int = 0
    discover_lists: int = 0
    queued_sessions: int = 0
    removed_sessions: int = 0  # 対象から外れた人を含む未実行の会話（取り消し）
    completed: int = 0
    matched_pairs: int = 0  # 双方 OK で提案を作った会話
    discarded: int = 0  # 連絡先などを含んでいたため破棄
    # 判定の AI が、会話に出るべきでない内容（勧誘・差別など）を見つけた会話と、種類ごとの数
    # （設計判断 101。見つかった会話からは提案を作らない）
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
    notified_users: int = 0
    # アプリのプッシュ通知（設計判断 102。PUSH_ENABLED のときだけ）
    pushed: int = 0
    push_failed: int = 0
    errors: list[str] = field(default_factory=list)


@dataclass(frozen=True)
class _Outcome:
    kind: str  # completed / discarded / retry / failed / skipped / unavailable
    tokens: int = 0
    proposals: tuple[dict[str, Any], ...] = ()
    matched: bool = False
    concerns: tuple[str, ...] = ()  # 判定の AI が見つけた不適切な内容の種類（1件ずつ）
    spend_limit: bool = False  # unavailable のうち、月の支払い上限に当たった（設計判断 154）


def total_tokens(usage: Mapping[str, Any]) -> int:
    if isinstance(usage.get("total_tokens"), int | float):
        return int(usage["total_tokens"])
    return int(usage.get("input_tokens") or 0) + int(usage.get("output_tokens") or 0)


def _judgment_rows(result: SessionResult) -> list[dict[str, Any]]:
    # concerns は、その判定から見た相手の AI の発言について（DB で発言した側の利用者に結び付ける）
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
        push: PushSender | None = None,
    ) -> None:
        self._repo = repo
        self._engine = engine
        self._notifier = notifier
        self._settings = settings
        self._now = now or (lambda: datetime.now(JST))
        self._persona_generator = persona_generator
        self._persona_refresh_unavailable = 0
        self._persona_refresh_spend_limit = False
        self._push = push

    # ------------------------------------------------------------------ 全体

    def run(self) -> BatchReport:
        now = self._now()
        run_date = now.astimezone(JST).date()
        report = BatchReport(
            run_date=run_date.isoformat(), engine=f"{self._engine.name}/{self._engine.version}"
        )
        repo = self._repo

        # 古い位置情報は、段階によらず毎晩消す（最後の更新から90日。設計判断 118）
        report.purged_locations = repo.purge_stale_locations()

        # 質問票を直したのに、あなたのAIが古いままの人は、作り直す（会話の前に）。
        # すぐの作り直しは1日3回までなので、超えた分はここで反映する。
        # 事前登録の間も、挙動テストの晩も作り直す
        # （設計判断 153。それまでは、事前登録の間と挙動テストの晩は作り直さなかった）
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

        rows = (
            repo.list_test_matching_candidates() if test_only else repo.list_matching_candidates()
        )
        candidates = [Candidate.from_row(row) for row in rows]
        by_id = {c.user_id: c for c in candidates}
        report.candidates = len(candidates)
        plans = self._plans({c.plan for c in candidates})

        # 候補ペアを選び、queued の会話として作る
        load = Counter[str]()
        for row in repo.list_session_load(run_date):
            load[row["user_a"]] += 1
            load[row["user_b"]] += 1
        bonus = self._ai_bonus_users(now)
        # 毎晩の枠の残り（1晩に話す人数から、今日すでに作った会話を引く）。
        # 友だち紹介の特典の期間中は、1晩に話す人数が2倍になる
        daily_left = {
            c.user_id: int(plans[c.plan]["daily_sessions"])
            * (REFERRAL_AI_BONUS_MULTIPLIER if c.user_id in bonus else 1)
            - load[c.user_id]
            for c in candidates
        }
        # 返事待ちの上限までの残り（設計判断 124）。返事をしていないAIマッチングが上限に
        # 達した人には、返事をするか期限が切れるまで、会話を作らない
        # （今夜の会話が全部AIマッチングになっても、上限を超えない）
        room = {
            c.user_id: int(plans[c.plan]["max_pending_proposals"]) - c.pending_proposals
            for c in candidates
        }
        excluded = {pair_key(x, y) for x, y in repo.list_excluded_pairs()}

        # さがすで選ばれたお相手との会話（毎晩の枠とは別）。作った組は、毎晩の組み合わせから外す。
        # 選ばれた人の返事待ちの残りを使う（選んだ本人は、自分で選んだので、
        # 残りがなくても話す）。さがすは本物の利用者の機能なので、挙動テストの晩は動かさない
        if not test_only:
            excluded |= self._schedule_picks(by_id, excluded, run_date, now, report, room)

        # 友だち紹介の特典の期間中の人は、返事待ちが上限に届くまでは、2倍の枠をそのまま使う
        # （上限を「超えない線」ではなく「止める線」として使う。その晩の会話が全部
        # AIマッチングになると、上限を超えることがある。上限に届いたら、ほかの人と同じく止める。
        # オーナーの判断。設計判断 164）
        quota = {
            uid: max(0, left if uid in bonus and room[uid] > 0 else min(left, room[uid]))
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
                    "engine_version": self._engine.version,
                    "run_date": run_date.isoformat(),
                }
                for p in pairs
            ]
        )
        excluded |= {pair_key(p.a.user_id, p.b.user_id) for p in pairs}

        # 翌日のさがすの一覧の候補（今夜会話する組は除く）。会話を始める前に作り、
        # 会話が長引いても朝に間に合わせる
        if not test_only:
            self._refresh_discover_lists(candidates, excluded, run_date, report)

        # 未実行の会話（前日からの持ち越しを含む）を古い順に実行する
        queued = repo.list_queued_sessions()
        runnable = [s for s in queued if s["user_a"] in by_id and s["user_b"] in by_id]
        # 対象から外れた人の会話は取り消す。挙動テストの晩は、テストの対象しか見ていないので、
        # ほかの人の会話には触れない（β版のあとの晩に、ふだんどおり片付く）
        removed = (
            []
            if test_only
            else [s["id"] for s in queued if s["user_a"] not in by_id or s["user_b"] not in by_id]
        )
        if removed:
            repo.delete_queued_sessions(removed)
        report.queued_sessions = len(runnable)
        report.removed_sessions = len(removed)

        limit = repo.get_setting("daily_token_limit")
        report.token_limit = int(limit) if limit is not None else None
        threshold = float(repo.get_setting("judgment_score_threshold") or 0.6)
        used = repo.tokens_used_on(run_date)
        proposals: list[dict[str, Any]] = []
        used = self._run_sessions(
            runnable, by_id, plans, threshold, run_date, used, report, proposals
        )
        report.tokens_used = used

        report.notified_users = self._notify_proposals(proposals, plans)
        self._push_proposals(proposals, report)
        if test_only:
            self._answer_as_test_agents(run_date, report)
        report.persona_refresh_unavailable = self._persona_refresh_unavailable
        if self._persona_refresh_spend_limit:
            report.api_spend_limit_reached = True
        self._alert_operator_if_needed(report)
        self._alert_api_unavailable(report)
        self._alert_flags(report)
        return report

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
                    "engine_version": self._engine.version,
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
        """翌日のさがすの一覧の候補を作り直す。失敗しても、前の晩の一覧を残して会話を続ける。"""
        size = self._settings.batch_discover_size
        if size <= 0:
            return
        try:
            lists = rank_partners(candidates, excluded, run_date, size)
            report.discover_lists = self._repo.save_discover_lists(run_date, lists)
        except Exception as exc:
            logger.exception("failed to refresh discover lists")
            report.errors.append(f"discover lists: {type(exc).__name__}")

    # ------------------------------------------------------------------ 会話の実行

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
        今夜の AIマッチングにもすぐ返事をするので、テスト用アカウントが後から「いいね」したときに、
        本番と同じく本マッチングの画面とお知らせが出る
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

    def _ai_bonus_users(self, now: datetime) -> set[str]:
        """友だち紹介の特典で会話が増える人。読めなくても、特典なしでバッチは続ける。"""
        try:
            return self._repo.list_ai_bonus_users(now)
        except Exception:
            logger.exception("failed to load referral AI bonuses")
            return set()

    def _plans(self, names: set[str]) -> dict[str, dict[str, Any]]:
        plans: dict[str, dict[str, Any]] = {}
        for name in names | {"free"}:
            row = self._repo.get_plan_limits(name) or {}
            plans[name] = {**DEFAULT_PLAN, **{k: v for k, v in row.items() if v is not None}}
        return plans

    def _run_sessions(
        self,
        sessions: list[dict[str, Any]],
        by_id: dict[str, Candidate],
        plans: dict[str, dict[str, Any]],
        threshold: float,
        run_date: date,
        used: int,
        report: BatchReport,
        proposals: list[dict[str, Any]],
    ) -> int:
        limit = report.token_limit
        estimate = max(0, self._settings.batch_session_token_estimate)
        concurrency = max(1, self._settings.batch_concurrency)
        pending = deque(sessions)
        in_flight: dict[Future[_Outcome], dict[str, Any]] = {}
        failure_limit = max(1, self._settings.batch_api_failure_limit)
        unavailable_in_a_row = 0
        api_stopped = False

        def fits_budget() -> bool:
            # 実行中の会話は見込みのトークン数を確保しておき、上限を越えないようにする
            return limit is None or used + (len(in_flight) + 1) * estimate <= limit

        with ThreadPoolExecutor(max_workers=concurrency) as pool:
            while pending or in_flight:
                while (
                    pending and len(in_flight) < concurrency and fits_budget() and not api_stopped
                ):
                    session = pending.popleft()
                    a, b = by_id[session["user_a"]], by_id[session["user_b"]]
                    plan_a, plan_b = plans[a.plan], plans[b.plan]
                    # 2人のプランが違うときは、控えめな方（ターン数と期限の短い方）に合わせる
                    cfg = EngineConfig(
                        max_turns=min(int(plan_a["max_turns"]), int(plan_b["max_turns"])),
                        score_threshold=threshold,
                    )
                    ttl = min(int(plan_a["proposal_ttl_hours"]), int(plan_b["proposal_ttl_hours"]))
                    future = pool.submit(self._run_one, session, a, b, cfg, ttl, run_date)
                    in_flight[future] = session
                if not in_flight:
                    break  # 上限に届いたか、Claude API が使えないので、残りは翌日へ
                done, _ = wait(in_flight, return_when=FIRST_COMPLETED)
                for future in done:
                    session = in_flight.pop(future)
                    try:
                        outcome = future.result()
                    except Exception as exc:  # _run_one の中で処理しきれなかったもの
                        logger.exception("session %s crashed", session["id"])
                        report.errors.append(f"{session['id']}: {exc}")
                        report.failed += 1
                        continue
                    used += outcome.tokens
                    self._count(outcome, report)
                    proposals.extend(outcome.proposals)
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
        if outcome.kind == "completed":
            report.completed += 1
            report.matched_pairs += 1 if outcome.matched else 0
            if outcome.concerns:
                report.flagged_sessions += 1
                for category in outcome.concerns:
                    report.flags[category] = report.flags.get(category, 0) + 1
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

    def _run_one(
        self,
        session: dict[str, Any],
        a: Candidate,
        b: Candidate,
        cfg: EngineConfig,
        ttl_hours: int,
        run_date: date,
    ) -> _Outcome:
        repo = self._repo
        attempt = int(session.get("attempt") or 0) + 1
        claimed = repo.claim_session(
            session["id"],
            attempt,
            run_date,
            a.persona_id,
            b.persona_id,
            self._engine.name,
            self._engine.version,
        )
        if not claimed:
            return _Outcome("skipped")

        persona_a = self._persona_input(a, run_date)
        persona_b = self._persona_input(b, run_date)
        try:
            result = run_session_safely(self._engine, persona_a, persona_b, cfg)
        except UnsafeConversationError as exc:
            logger.warning("session %s discarded: %s", session["id"], exc)
            repo.release_session(session["id"], "failed", "unsafe_content", exc.token_usage)
            return _Outcome("discarded", tokens=total_tokens(exc.token_usage))
        except Exception as exc:
            if is_api_unavailable(exc):
                # 会話の中身のせいではないので、試した回数に数えずに翌日へ戻す（設計判断 86）
                logger.warning(
                    "session %s deferred: Claude API unavailable (%s)",
                    session["id"],
                    type(exc).__name__,
                )
                repo.release_session(
                    session["id"],
                    "queued",
                    f"api_unavailable: {type(exc).__name__}",
                    attempt=attempt - 1,
                )
                return _Outcome("unavailable", spend_limit=is_spend_limit_reached(exc))
            logger.exception("session %s failed (attempt %s)", session["id"], attempt)
            give_up = attempt >= self._settings.batch_max_attempts
            repo.release_session(
                session["id"], "failed" if give_up else "queued", f"{type(exc).__name__}: {exc}"
            )
            return _Outcome("failed" if give_up else "retry")

        both_ok = result.judgment_a.decision == "ok" and result.judgment_b.decision == "ok"
        usage = dict(result.token_usage)
        usage.setdefault("total_tokens", total_tokens(usage))
        try:
            rows = repo.complete_agent_session(
                session["id"],
                [
                    {"turn": m.turn, "speaker": m.speaker, "content": m.content}
                    for m in result.messages
                ],
                _judgment_rows(result),
                usage,
                both_ok,
                ttl_hours,
            )
        except Exception as exc:
            logger.exception("session %s could not be saved", session["id"])
            give_up = attempt >= self._settings.batch_max_attempts
            repo.release_session(
                session["id"],
                "failed" if give_up else "queued",
                f"save failed: {type(exc).__name__}: {exc}",
                usage,
            )
            return _Outcome("failed" if give_up else "retry", tokens=total_tokens(usage))
        return _Outcome(
            "completed",
            tokens=total_tokens(usage),
            proposals=tuple(rows),
            matched=both_ok,
            concerns=tuple(
                c.category for j in (result.judgment_a, result.judgment_b) for c in j.concerns
            ),
        )

    @staticmethod
    def _persona_input(c: Candidate, run_date: date) -> PersonaInput:
        # 譲れない条件は、ペルソナの値に実行日時点のプロフィール（性別・年齢・居住地）を重ねて渡す
        facts = c.facts(run_date)
        row = {"persona_text": c.persona_text, "hard_constraints": facts, "style": dict(c.style)}
        return persona_input(c.user_id, c.display_name, row, facts["age"], c.prefecture)

    # ------------------------------------------------------------------ 通知

    def _notify_proposals(
        self, proposals: list[dict[str, Any]], plans: dict[str, dict[str, Any]]
    ) -> int:
        """AIマッチングした人にメールで知らせる（1人1通。通知をオフにした人には送らない）。"""
        counts = Counter(row["user_id"] for row in proposals)
        if not counts:
            return 0
        try:
            targets = self._repo.get_notification_targets(list(counts))
        except Exception:
            logger.exception("failed to load notification targets")
            return 0
        site = self._settings.site_url.rstrip("/")
        sent = 0
        for target in targets:
            count = counts[target.user_id]
            name = f"{target.display_name}さん" if target.display_name else "こんにちは"
            text = (
                f"{name}\n\n"
                "あなたのAIが、お相手のAIと先に話しておきました。\n"
                f"AIマッチングしたお相手が{count}人います。AIどうしの会話を読んで、"
                "気になったら「いいね」しましょう。お互いに「いいね」すると本マッチングです。\n\n"
                f"{site}/home\n\n"
                "回答には期限があります。期限を過ぎると「いいね」できなくなります。\n"
                f"メールの通知は設定から止められます：{site}/settings\n\n"
                "Sakini"
            )
            if self._notifier.send(target.email, "【Sakini】AIマッチングしました", text):
                sent += 1
        return sent

    def _push_proposals(self, proposals: list[dict[str, Any]], report: BatchReport) -> None:
        """AIマッチングした人のアプリに、プッシュ通知でも知らせる（設計判断 102）。

        プッシュ通知をオンにしている人の端末だけに送る（メールの設定とは別）。お相手の名前は書かない。
        届かなくなった宛先は消す。送れなくてもバッチは止めない
        """
        counts = Counter(row["user_id"] for row in proposals)
        if self._push is None or not counts:
            return
        try:
            targets = self._repo.list_push_targets(list(counts))
        except Exception:
            logger.exception("failed to load push targets")
            return
        messages = [
            PushMessage(
                to=token,
                title="AIマッチングしました",
                body=f"AIマッチングしたお相手が{counts[user_id]}人います。AIどうしの会話を読んでみましょう。",
                url="/proposals",
            )
            for user_id, token in targets
        ]
        if not messages:
            return
        result = self._push.send(messages)
        report.pushed += result.sent
        report.push_failed += result.failed
        if result.unregistered:
            try:
                self._repo.delete_push_tokens(result.unregistered)
            except Exception:
                logger.exception("failed to delete unregistered push tokens")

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
            "回した会話は、次の日次バッチで、試した回数を増やさずにやり直します。\n"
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
        """判定の AI が、会話に出るべきでない内容を見つけたら、運営に知らせる（設計判断 101）。

        勧誘の前ぶれ（判定の指示 v4。設計判断 104）も知らせるが、その会話の提案は止めていない。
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
            handling = "勧誘の前ぶれは知らせるだけで、提案は止めていません。"
            subject = "【Sakini運営】AIどうしの会話に、勧誘の前ぶれが見つかりました"
        else:
            found = "出るべきでない内容"
            handling = "見つかった会話からは提案を作っていません" + (
                "（勧誘の前ぶれだけの会話は、知らせるだけで、提案は止めていません）。"
                if signs
                else "。"
            )
            subject = "【Sakini運営】AIどうしの会話に、出るべきでない内容が見つかりました"
        text = (
            f"日次バッチ（{report.run_date}）で、判定の AI が、AIどうしの会話に{found}を"
            "見つけました。\n\n"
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
    from sakini_worker.push import build_push_sender
    from sakini_worker.repository import SupabaseRepository

    settings = settings or get_settings()
    repo = SupabaseRepository(
        settings.supabase_url, settings.supabase_secret_key, settings.request_timeout_seconds
    )
    try:
        engine = get_engine(settings.conversation_engine, settings)
        generator = get_persona_generator(settings.persona_generator, settings)
        batch = DailyMatchingBatch(
            repo,
            engine,
            build_notifier(settings),
            settings,
            persona_generator=generator,
            push=build_push_sender(settings),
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
