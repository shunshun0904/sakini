"""日次バッチ（候補選定 → 会話 → 判定 → 提案 → 通知）。DB と LLM は偽物に差し替える。"""

from collections.abc import Sequence
from datetime import datetime, timedelta

import anthropic
import httpx
import pytest

from sakini_worker.batch import JST, DailyMatchingBatch
from sakini_worker.config import Settings
from sakini_worker.engine import EngineConfig, Judgment, PersonaInput, SessionResult, Turn
from sakini_worker.engine.base import Concern
from sakini_worker.notify import ConsoleNotifier
from sakini_worker.persona import PersonaGenerator, TemplatePersonaGenerator
from sakini_worker.push import PushMessage, PushResult, PushSender

from .fakes import FakeBatchRepository

NOW = datetime(2026, 11, 24, 21, 0, tzinfo=JST)
API_REQUEST = httpx.Request("POST", "https://api.anthropic.com/v1/messages")


def spend_limit_error() -> anthropic.EnforcedSpendLimitReachedError:
    """段階ごとの月の支払い上限に当たったときの 429（設計判断 154）。"""
    body = {
        "type": "error",
        "error": {
            "type": "rate_limit_error",
            "message": "monthly spend limit reached",
            "details": {"error_code": "enforced_spend_limit_reached"},
        },
    }
    return anthropic.EnforcedSpendLimitReachedError(
        "spend limit", response=httpx.Response(429, request=API_REQUEST), body=body
    )


class SpendLimitedPersonaGenerator:
    """月の支払い上限に当たって、あなたのAIを作れない生成器。"""

    name = "spend-limited"
    version = "1.0.0"

    def generate(self, profile: object, answers: object) -> object:
        raise spend_limit_error()


class ScriptedEngine:
    """ペアごとに判定・失敗・連絡先の混入を決めておける会話エンジン。"""

    name = "scripted"
    version = "1.0.0"

    def __init__(
        self,
        decisions: dict[frozenset[str], tuple[str, str]] | None = None,
        tokens: int = 1000,
        fail: set[frozenset[str]] | None = None,
        unsafe: set[frozenset[str]] | None = None,
        api_down: bool = False,
        judgments: dict[frozenset[str], tuple[Judgment, Judgment]] | None = None,
        api_error: anthropic.APIError | None = None,
    ) -> None:
        self.decisions = decisions or {}
        self.judgments = judgments or {}
        self.tokens = tokens
        self.fail = fail or set()
        self.unsafe = unsafe or set()
        self.api_down = api_down
        self.api_error = api_error  # api_down のときに起きる例外（既定は接続できない）
        self.calls: list[tuple[PersonaInput, PersonaInput, EngineConfig]] = []

    def run(self, a: PersonaInput, b: PersonaInput, cfg: EngineConfig) -> SessionResult:
        self.calls.append((a, b, cfg))
        key = frozenset((a.user_id, b.user_id))
        if self.api_down:
            # Claude API が使えない（LangGraph の中で起きても、元の例外が残る）
            raise RuntimeError("graph failed") from (
                self.api_error or anthropic.APIConnectionError(request=API_REQUEST)
            )
        if key in self.fail:
            raise RuntimeError("LLM is unavailable")
        first = "よければ 090-1234-5678 に電話してください" if key in self.unsafe else "こんにちは"
        da, db = self.decisions.get(key, ("ok", "ok"))
        judgment_a, judgment_b = self.judgments.get(
            key,
            (
                Judgment(da, 0.8 if da == "ok" else 0.2, ["話が広がった"]),
                Judgment(db, 0.7 if db == "ok" else 0.3, ["価値観が近い"]),
            ),
        )
        return SessionResult(
            messages=[Turn(0, "a", first), Turn(1, "b", "はじめまして")],
            judgment_a=judgment_a,
            judgment_b=judgment_b,
            token_usage={
                "input_tokens": self.tokens - 100,
                "output_tokens": 100,
                "total_tokens": self.tokens,
            },
        )


def pair(x: str, y: str) -> frozenset[str]:
    return frozenset((x, y))


@pytest.fixture
def repo() -> FakeBatchRepository:
    return FakeBatchRepository()


def make_batch(
    repo: FakeBatchRepository,
    engine: ScriptedEngine | None = None,
    persona_generator: PersonaGenerator | None = None,
    push: PushSender | None = None,
    **settings,
) -> tuple[DailyMatchingBatch, ScriptedEngine, ConsoleNotifier]:
    engine = engine or ScriptedEngine()
    notifier = ConsoleNotifier()
    defaults = {
        "batch_concurrency": 2,
        "batch_max_attempts": 2,
        "batch_session_token_estimate": 1000,
        "mail_operator_to": "ops@example.com",
        "site_url": "https://sakini.example",
    }
    cfg = Settings(_env_file=None, **{**defaults, **settings})
    batch = DailyMatchingBatch(
        repo, engine, notifier, cfg, now=lambda: NOW, persona_generator=persona_generator, push=push
    )
    return batch, engine, notifier


def add_man(repo: FakeBatchRepository, user_id: str, **overrides) -> None:
    overrides.setdefault("gender", "male")
    overrides.setdefault("seeking_gender", "female")
    overrides.setdefault("birth_date", "1992-06-10")
    repo.add_candidate(user_id, **overrides)


def test_both_ok_creates_proposals_and_notifies(repo: FakeBatchRepository) -> None:
    repo.add_candidate("a", display_name="ひより")
    add_man(repo, "b", display_name="みなと")
    batch, engine, notifier = make_batch(repo)

    report = batch.run()

    assert (report.created_sessions, report.completed, report.matched_pairs) == (1, 1, 1)
    session = repo.session_between("a", "b")
    assert session is not None
    assert session["status"] == "done"
    assert session["run_date"] == "2026-11-24"
    assert session["engine_name"] == "scripted"
    assert session["persona_a_id"] == f"persona-{session['user_a']}"
    assert [j["side"] for j in session["judgments"]] == ["a", "b"]
    assert session["token_usage"]["total_tokens"] == 1000
    assert {p["user_id"] for p in repo.proposals} == {"a", "b"}
    assert all(p["ttl_hours"] == 72 for p in repo.proposals)
    assert sorted(to for to, _, _ in notifier.sent) == ["a@example.com", "b@example.com"]
    _, subject, text = next(m for m in notifier.sent if m[0] == "a@example.com")
    assert subject == "【Sakini】AIマッチングしました"
    assert "AIマッチングしたお相手が1人います" in text
    assert "ひよりさん" in text and "https://sakini.example/home" in text
    assert "みなと" not in text  # 相手の名前はメールに書かない
    assert report.notified_users == 2

    # 会話エンジンには、プロフィールの性別・年齢・居住地を重ねた条件が渡る
    a_input = next(p for call in engine.calls for p in call[:2] if p.user_id == "a")
    assert a_input.hard_constraints["gender"] == "female"
    assert a_input.hard_constraints["age"] == 31
    assert a_input.hard_constraints["prefecture"] == "13"
    assert engine.calls[0][2].max_turns == 12


class RecordingPush:
    """プッシュ通知を送ったことにする（gone の宛先は、届かなくなったものとして返す）。"""

    def __init__(self, gone: set[str] | None = None) -> None:
        self.gone = gone or set()
        self.sent: list[PushMessage] = []

    def send(self, messages: Sequence[PushMessage]) -> PushResult:
        result = PushResult()
        for message in messages:
            if message.to in self.gone:
                result.failed += 1
                result.unregistered.append(message.to)
            else:
                self.sent.append(message)
                result.sent += 1
        return result


def test_matched_people_also_get_a_push_on_every_device(repo: FakeBatchRepository) -> None:
    repo.add_candidate("a", display_name="ひより")
    add_man(repo, "b", display_name="みなと")
    repo.push_tokens = {"a": ["ExponentPushToken[a1]", "ExponentPushToken[a2]"]}
    repo.push_tokens["b"] = ["ExponentPushToken[old]"]
    repo.notifications_off.add("a")  # メールを止めていても、プッシュ通知は届く
    push = RecordingPush(gone={"ExponentPushToken[old]"})
    batch, _, notifier = make_batch(repo, push=push)

    report = batch.run()

    assert [to for to, _, _ in notifier.sent] == ["b@example.com"]
    assert [m.to for m in push.sent] == ["ExponentPushToken[a1]", "ExponentPushToken[a2]"]
    message = push.sent[0]
    assert (message.title, message.url) == ("AIマッチングしました", "/proposals")
    assert "お相手が1人います" in message.body and "みなと" not in message.body
    assert (report.pushed, report.push_failed) == (2, 1)
    # アプリを消した端末など、届かなくなった宛先は消す
    assert repo.deleted_push_tokens == ["ExponentPushToken[old]"]


def test_no_push_without_the_setting(repo: FakeBatchRepository) -> None:
    repo.add_candidate("a")
    add_man(repo, "b")
    repo.push_tokens = {"a": ["ExponentPushToken[a1]"]}
    batch, _, _ = make_batch(repo)  # PUSH_ENABLED でないときは、送る仕組みを渡さない

    report = batch.run()

    assert (report.matched_pairs, report.pushed) == (1, 0)


def test_no_proposal_unless_both_say_ok(repo: FakeBatchRepository) -> None:
    repo.add_candidate("a")
    add_man(repo, "b")
    batch, _, notifier = make_batch(repo, ScriptedEngine(decisions={pair("a", "b"): ("ok", "ng")}))

    report = batch.run()

    assert (report.completed, report.matched_pairs) == (1, 0)
    assert repo.proposals == []
    assert notifier.sent == []


def test_inappropriate_content_is_saved_and_reported_to_the_operator(
    repo: FakeBatchRepository,
) -> None:
    repo.add_candidate("a")
    add_man(repo, "b")
    # A の判定の AI が、B の AI の発言に勧誘と18歳未満の疑いを見つけた
    # （エンジンが A の側を NG にする）
    flagged = Judgment(
        "ng",
        0.2,
        ["お相手のAIの発言に、会話に出るべきでない内容（勧誘・売り込み・18歳未満の疑い）があった"],
        [Concern("solicitation", "投資の勉強会に来ませんか"), Concern("minor", "高校2年生です")],
    )
    engine = ScriptedEngine(
        judgments={pair("a", "b"): (flagged, Judgment("ok", 0.7, ["価値観が近い"]))}
    )
    batch, _, notifier = make_batch(repo, engine)

    report = batch.run()

    assert (report.completed, report.matched_pairs) == (1, 0)
    assert (report.flagged_sessions, report.flags) == (1, {"solicitation": 1, "minor": 1})
    session = repo.session_between("a", "b")
    assert session is not None
    # concerns は判定ごとに保存する（DB が、発言した側の利用者に結び付ける）
    assert [j["concerns"] for j in session["judgments"]] == [
        [
            {"category": "solicitation", "excerpt": "投資の勉強会に来ませんか"},
            {"category": "minor", "excerpt": "高校2年生です"},
        ],
        [],
    ]
    assert repo.proposals == []
    [(to, subject, text)] = notifier.sent
    assert to == "ops@example.com"
    assert subject == "【Sakini運営】AIどうしの会話に、出るべきでない内容が見つかりました"
    assert "見つかった会話：1件" in text
    assert "内訳：勧誘・売り込み 1件、18歳未満の疑い 1件" in text
    assert "18歳未満の疑いは、先に確かめてください" in text
    assert "https://sakini.example/admin/conversation-flags" in text
    # 運営へのメールに、発言の中身は書かない（画面で確かめる）
    assert "投資の勉強会" not in text


def test_solicitation_signs_are_reported_without_stopping_the_proposal(
    repo: FakeBatchRepository,
) -> None:
    repo.add_candidate("a")
    add_man(repo, "b")
    # A の判定の AI が、B の AI の発言に勧誘の前ぶれを見つけた（判定の指示 v4。設計判断 104）。
    # 前ぶれだけなら、エンジンは判定を変えない
    signed = Judgment(
        "ok", 0.8, ["話が広がった"], [Concern("solicitation_sign", "投資の勉強会を主宰しています")]
    )
    engine = ScriptedEngine(
        judgments={pair("a", "b"): (signed, Judgment("ok", 0.7, ["価値観が近い"]))}
    )
    batch, _, notifier = make_batch(repo, engine)

    report = batch.run()

    assert (report.completed, report.matched_pairs) == (1, 1)
    assert (report.flagged_sessions, report.flags) == (1, {"solicitation_sign": 1})
    assert len(repo.proposals) == 2
    session = repo.session_between("a", "b")
    assert session is not None
    assert session["judgments"][0]["concerns"] == [
        {"category": "solicitation_sign", "excerpt": "投資の勉強会を主宰しています"}
    ]
    alerts = [m for m in notifier.sent if m[0] == "ops@example.com"]
    [(_, subject, text)] = alerts
    assert subject == "【Sakini運営】AIどうしの会話に、勧誘の前ぶれが見つかりました"
    assert "内訳：勧誘の前ぶれ 1件" in text
    assert "勧誘の前ぶれは知らせるだけで、提案は止めていません。" in text
    assert "提案を作っていません" not in text
    assert "投資の勉強会" not in text


def test_notifications_follow_user_settings(repo: FakeBatchRepository) -> None:
    repo.add_candidate("a")
    add_man(repo, "b")
    repo.notifications_off.add("b")
    batch, _, notifier = make_batch(repo)

    batch.run()

    assert [to for to, _, _ in notifier.sent] == ["a@example.com"]


def test_daily_quota_counts_sessions_already_made_today(repo: FakeBatchRepository) -> None:
    add_man(repo, "b")
    for i in range(5):
        repo.add_candidate(f"a{i}")
    repo.add_candidate("past")
    repo.add_session("b", "past", status="done", run_date="2026-11-24")

    report = batch_run(repo)

    assert report.created_sessions == 2  # K=3 から、今日すでに1件
    assert sum(1 for s in repo.sessions if "b" in (s["user_a"], s["user_b"])) == 3


def test_people_with_too_many_pending_matches_get_no_new_sessions(
    repo: FakeBatchRepository,
) -> None:
    # 返事をしていないAIマッチングが上限（5人）の人には、毎晩の会話を作らない。
    # 4人なら、今夜の会話が全部AIマッチングになっても5人を超えないよう、あと1人まで（設計判断 124）
    repo.add_candidate("full", pending_proposals=5)
    repo.add_candidate("almost", pending_proposals=4)
    repo.add_candidate("free")
    for i in range(6):
        add_man(repo, f"m{i}")

    batch_run(repo)

    def sessions_of(user_id: str) -> int:
        return sum(1 for s in repo.sessions if user_id in (s["user_a"], s["user_b"]))

    assert (sessions_of("full"), sessions_of("almost"), sessions_of("free")) == (0, 1, 3)


def test_stale_personas_are_refreshed_before_matching(repo: FakeBatchRepository) -> None:
    # 質問票を直したのに、あなたのAIが古いままの人（a）と、回答がそろっていない人（x）
    repo.add_user("a")
    repo.add_user("x", answers={})
    repo.stale_personas = ["a", "x"]
    add_man(repo, "b")
    repo.add_candidate("a")
    batch, _, _ = make_batch(repo, persona_generator=TemplatePersonaGenerator())

    report = batch.run()

    # 作り直せた人だけを数え、作り直せなかった人がいても会話は続ける
    assert report.refreshed_personas == 1
    assert [p["user_id"] for p in repo.personas] == ["a"]
    assert report.created_sessions == 1


def test_persona_refresh_respects_the_limit(repo: FakeBatchRepository) -> None:
    for user_id in ("a", "c", "d"):
        repo.add_user(user_id)
    repo.stale_personas = ["a", "c", "d"]
    batch, _, _ = make_batch(
        repo, persona_generator=TemplatePersonaGenerator(), batch_persona_refresh_limit=2
    )

    assert batch.run().refreshed_personas == 2


def test_stale_personas_are_refreshed_during_prelaunch_too(repo: FakeBatchRepository) -> None:
    # すぐの作り直しは1日3回までなので、超えた分は事前登録の間も毎晩反映する（設計判断 153）
    repo.add_user("a")
    repo.stale_personas = ["a"]
    repo.settings["service_phase"] = "prelaunch"
    batch, _, _ = make_batch(repo, persona_generator=TemplatePersonaGenerator())

    report = batch.run()

    assert report.refreshed_personas == 1
    assert [p["user_id"] for p in repo.personas] == ["a"]
    assert report.created_sessions == 0  # AIマッチングはまだ始めない


def test_stale_personas_are_refreshed_on_test_nights_too(repo: FakeBatchRepository) -> None:
    repo.add_user("a")
    repo.stale_personas = ["a"]
    repo.settings["service_phase"] = "prelaunch"
    repo.settings["test_matching"] = True
    batch, _, _ = make_batch(repo, persona_generator=TemplatePersonaGenerator())

    report = batch.run()

    assert report.test_only
    assert report.refreshed_personas == 1


def test_no_ai_matching_during_prelaunch(repo: FakeBatchRepository) -> None:
    add_man(repo, "b")
    repo.add_candidate("a")
    repo.settings["service_phase"] = "prelaunch"  # 事前登録のあいだ

    report = batch_run(repo)

    assert report.phase == "prelaunch"
    assert report.created_sessions == 0
    assert repo.sessions == []


@pytest.mark.parametrize("phase", ["prelaunch", "beta", "live"])
def test_stale_locations_are_purged_every_night_in_any_phase(
    repo: FakeBatchRepository, phase: str
) -> None:
    # 最後の更新から90日たった位置情報は、事前登録のあいだも毎晩消す（設計判断 118）
    repo.settings["service_phase"] = phase
    repo.purged_locations = 2

    report = batch_run(repo)

    assert repo.location_purges == 1
    assert report.purged_locations == 2


def test_ai_matching_runs_during_beta(repo: FakeBatchRepository) -> None:
    add_man(repo, "b")
    repo.add_candidate("a")
    repo.settings["service_phase"] = "beta"

    report = batch_run(repo)

    assert report.phase == "beta"
    assert report.created_sessions == 1


def test_referral_ai_bonus_doubles_conversations_per_night(repo: FakeBatchRepository) -> None:
    # 友だち紹介の特典の期間中は、1晩に話す人数が2倍（K=3 なら6人。設計判断 164）
    add_man(repo, "b")
    add_man(repo, "c")
    for i in range(8):
        repo.add_candidate(f"a{i}")
    repo.ai_bonus.add("b")

    batch_run(repo)

    def sessions_of(user_id: str) -> int:
        return sum(1 for s in repo.sessions if user_id in (s["user_a"], s["user_b"]))

    # 話せる相手が8人いても6人まで。特典のない人は3人のまま
    assert (sessions_of("b"), sessions_of("c")) == (6, 3)


def test_referral_ai_bonus_stops_at_the_pending_limit(repo: FakeBatchRepository) -> None:
    # 特典の期間中の人は、返事待ちの上限（5人）に届くまでは2倍の枠をそのまま使い
    # （上限を超えることがある）、届いたら、ほかの人と同じく止める
    # （オーナーの判断。設計判断 124・164）
    repo.add_candidate("bonus_full", pending_proposals=5)
    repo.add_candidate("bonus_almost", pending_proposals=4)
    repo.add_candidate("almost", pending_proposals=4)
    for i in range(8):
        add_man(repo, f"m{i}")
    repo.ai_bonus.update({"bonus_full", "bonus_almost"})

    batch_run(repo)

    def sessions_of(user_id: str) -> int:
        return sum(1 for s in repo.sessions if user_id in (s["user_a"], s["user_b"]))

    assert (sessions_of("bonus_full"), sessions_of("bonus_almost"), sessions_of("almost")) == (
        0,
        6,
        1,
    )


def batch_run(repo: FakeBatchRepository, **settings):
    batch, _, _ = make_batch(repo, **settings)
    return batch.run()


def test_blocked_and_past_pairs_are_not_paired_again(repo: FakeBatchRepository) -> None:
    repo.add_candidate("a")
    repo.add_candidate("c")
    add_man(repo, "b")
    repo.blocks.add(("a", "b"))
    repo.add_session("b", "c", status="done", run_date="2026-11-01")

    report = batch_run(repo)

    assert report.created_sessions == 0
    assert len(repo.sessions) == 1


def test_token_limit_defers_the_rest_to_tomorrow(repo: FakeBatchRepository) -> None:
    repo.add_candidate("a1")
    repo.add_candidate("a2")
    add_man(repo, "b1")
    add_man(repo, "b2")
    repo.settings["daily_token_limit"] = 2500
    batch, engine, notifier = make_batch(repo, batch_concurrency=1)

    report = batch.run()

    assert report.created_sessions == 4
    assert (report.completed, report.deferred, report.tokens_used) == (2, 2, 2000)
    assert len(engine.calls) == 2
    assert sum(1 for s in repo.sessions if s["status"] == "queued") == 2
    alerts = [m for m in notifier.sent if m[0] == "ops@example.com"]
    assert len(alerts) == 1
    assert "2,000 / 上限 2,500" in alerts[0][2]
    assert "翌日へ回した会話：2件" in alerts[0][2]


def test_zero_token_limit_stops_all_conversations(repo: FakeBatchRepository) -> None:
    repo.add_candidate("a")
    add_man(repo, "b")
    repo.settings["daily_token_limit"] = 0
    batch, engine, _ = make_batch(repo)

    report = batch.run()

    assert engine.calls == []
    assert (report.created_sessions, report.deferred) == (1, 1)


def test_carried_over_sessions_run_first(repo: FakeBatchRepository) -> None:
    repo.add_candidate("a1")
    repo.add_candidate("a2")
    add_man(repo, "b", hard_constraints={"prefectures": []})
    old = repo.add_session("a2", "b", run_date="2026-11-23")  # 前日に上限で持ち越した会話
    repo.settings["daily_token_limit"] = 1000
    batch, engine, _ = make_batch(repo, batch_concurrency=1)

    report = batch.run()

    assert report.completed == 1
    assert {engine.calls[0][0].user_id, engine.calls[0][1].user_id} == {"a2", "b"}
    assert old["status"] == "done"
    assert old["run_date"] == "2026-11-24"  # 実行した日のトークンとして数える
    assert report.deferred == 1


def test_failed_sessions_are_retried_then_given_up(repo: FakeBatchRepository) -> None:
    repo.add_candidate("a")
    add_man(repo, "b")
    engine = ScriptedEngine(fail={pair("a", "b")})

    first, _, _ = make_batch(repo, engine)
    report = first.run()
    session = repo.session_between("a", "b")
    assert session is not None
    assert (report.retry_later, session["status"], session["attempt"]) == (1, "queued", 1)
    assert "LLM is unavailable" in session["error"]

    second, _, _ = make_batch(repo, engine)
    report = second.run()
    assert (report.failed, session["status"], session["attempt"]) == (1, "failed", 2)
    assert repo.proposals == []


def test_conversation_with_contact_details_is_discarded(repo: FakeBatchRepository) -> None:
    repo.add_candidate("a")
    add_man(repo, "b")
    batch, _, notifier = make_batch(repo, ScriptedEngine(unsafe={pair("a", "b")}))

    report = batch.run()

    session = repo.session_between("a", "b")
    assert session is not None
    assert report.discarded == 1
    assert (session["status"], session["error"]) == ("failed", "unsafe_content")
    assert session["messages"] == []  # 会話ログは保存しない
    assert session["token_usage"]["total_tokens"] == 1000  # 使ったトークンは記録する
    assert repo.proposals == [] and notifier.sent == []


def test_queued_sessions_of_people_no_longer_eligible_are_removed(
    repo: FakeBatchRepository,
) -> None:
    repo.add_candidate("a")
    repo.add_session("a", "paused-user")
    batch, engine, _ = make_batch(repo)

    report = batch.run()

    assert report.removed_sessions == 1
    assert repo.sessions == []
    assert engine.calls == []


def test_sessions_left_running_by_a_crashed_run_are_resumed(repo: FakeBatchRepository) -> None:
    repo.add_candidate("a")
    add_man(repo, "b")
    stale = repo.add_session("a", "b", status="running", attempt=1)
    stale["started_at"] = NOW - timedelta(hours=3)

    report = batch_run(repo)

    assert report.stale_sessions == 1
    assert (stale["status"], stale["attempt"]) == ("done", 2)


def test_save_failure_puts_the_session_back_in_the_queue(repo: FakeBatchRepository) -> None:
    repo.add_candidate("a")
    add_man(repo, "b")
    session = repo.add_session("a", "b")
    repo.fail_complete.add(session["id"])

    report = batch_run(repo)

    assert report.retry_later == 1
    assert session["status"] == "queued"
    assert session["error"].startswith("save failed")


def test_api_outage_defers_conversations_without_using_attempts(repo: FakeBatchRepository) -> None:
    """Claude API が使えないときは、試した回数に数えずに翌日へ回し、
    続けば残りを始めない（設計判断 86）。"""
    for i in range(3):
        repo.add_candidate(f"a{i}")
        add_man(repo, f"b{i}")
    engine = ScriptedEngine(api_down=True)
    batch, _, notifier = make_batch(repo, engine, batch_concurrency=1, batch_api_failure_limit=2)

    report = batch.run()

    assert report.created_sessions == 9
    # 2回続けて使えなかったので、残りの7件は始めない
    assert (report.api_unavailable, report.deferred_for_api, report.deferred) == (2, 7, 0)
    assert len(engine.calls) == 2
    assert all(s["status"] == "queued" for s in repo.sessions)
    assert all((s.get("attempt") or 0) == 0 for s in repo.sessions)  # 試した回数に数えない
    alerts = [m for m in notifier.sent if "Claude API が使えず" in m[1]]
    assert len(alerts) == 1
    assert alerts[0][0] == "ops@example.com"
    assert "使えずに翌日へ戻した会話：2件" in alerts[0][2]
    assert "始めずに翌日へ回した会話：7件" in alerts[0][2]
    assert not report.api_spend_limit_reached
    assert not [m for m in notifier.sent if "月の支払い上限" in m[1]]

    # 翌日に API が戻れば、ふだんどおり会話する
    engine.api_down = False
    report = make_batch(repo, engine, batch_concurrency=1)[0].run()
    assert report.completed == 9
    assert report.api_unavailable == 0


def test_ordinary_failures_still_use_attempts(repo: FakeBatchRepository) -> None:
    """Claude API のせいでない失敗は、これまでどおり試した回数に数え、運営には知らせない。"""
    repo.add_candidate("a")
    add_man(repo, "b")
    batch, _, notifier = make_batch(repo, ScriptedEngine(fail={pair("a", "b")}))
    report = batch.run()
    assert (report.retry_later, report.api_unavailable) == (1, 0)
    assert repo.session_between("a", "b")["attempt"] == 1
    assert not [m for m in notifier.sent if "Claude API が使えず" in m[1]]


def test_spend_limit_is_reported_with_its_own_subject(repo: FakeBatchRepository) -> None:
    """月の支払い上限に当たったら、翌月1日まで止まるので、件名と案内を分けて知らせる
    （設計判断 154）。会話は、ほかの使えないときと同じく、試した回数に数えずに翌日へ回す。"""
    repo.add_candidate("a")
    add_man(repo, "b")
    engine = ScriptedEngine(api_down=True, api_error=spend_limit_error())
    batch, _, notifier = make_batch(repo, engine)

    report = batch.run()

    assert report.api_unavailable == 1
    assert report.api_spend_limit_reached
    session = repo.session_between("a", "b")
    assert (session["status"], session.get("attempt") or 0) == ("queued", 0)
    alerts = [m for m in notifier.sent if "月の支払い上限" in m[1]]
    assert len(alerts) == 1
    assert alerts[0][0] == "ops@example.com"
    assert "翌月1日 9:00（日本時間）まで" in alerts[0][2]
    assert "https://platform.claude.com/usage/limits" in alerts[0][2]
    assert "使えずに翌日へ戻した会話：1件" in alerts[0][2]
    # ふつうの「使えず」のメールは、重ねて送らない
    assert not [m for m in notifier.sent if "Claude API が使えず" in m[1]]


def test_spend_limit_while_refreshing_personas_is_reported(repo: FakeBatchRepository) -> None:
    """あなたのAIの作り直しで上限に当たったときも、同じ件名で知らせる（設計判断 154）。"""
    repo.add_user("a")
    repo.stale_personas = ["a"]
    batch, _, notifier = make_batch(repo, persona_generator=SpendLimitedPersonaGenerator())

    report = batch.run()

    assert (report.refreshed_personas, report.persona_refresh_unavailable) == (0, 1)
    assert report.api_spend_limit_reached
    alerts = [m for m in notifier.sent if "月の支払い上限" in m[1]]
    assert len(alerts) == 1
    assert "作り直せなかったあなたのAI：1人" in alerts[0][2]


# ------------------------------------------------------------------ さがす（設計判断 122）


def one_session_per_night(repo: FakeBatchRepository) -> None:
    """毎晩の枠を1件にする（選ばれたお相手との会話が枠の外で作られるのを確かめるため）。"""
    repo.get_plan_limits = lambda plan: {  # type: ignore[method-assign]
        "plan": plan,
        "daily_sessions": 1,
        "max_turns": 12,
        "proposal_ttl_hours": 72,
    }


def test_picks_create_sessions_beyond_the_nightly_quota(repo: FakeBatchRepository) -> None:
    one_session_per_night(repo)
    repo.add_candidate("a")
    add_man(repo, "b")
    add_man(repo, "c")
    repo.add_pick("a", "c")
    batch, engine, _ = make_batch(repo)

    report = batch.run()

    # 毎晩の組み合わせは a と b（枠は1件）。c は a が選んだので、枠とは別に会話する
    assert (report.created_sessions, report.picked_sessions) == (1, 1)
    picked = repo.session_between("a", "c")
    assert picked is not None and picked["status"] == "done"
    assert (picked["user_a"], picked["user_b"]) == ("a", "c")  # 選んだ人の AI から話しかける
    assert picked["persona_a_id"] == "persona-a" and picked["engine_name"] == "scripted"
    pick = repo.pick("a", "c")
    assert (pick["status"], pick["session_id"]) == ("scheduled", picked["id"])
    assert repo.session_between("a", "b") is not None
    assert {frozenset((x.user_id, y.user_id)) for x, y, _ in engine.calls} == {
        pair("a", "b"),
        pair("a", "c"),
    }
    # 選んだお相手とも、双方 OK なら提案ができる
    assert {(p["user_id"], p["counterpart_id"]) for p in repo.proposals} >= {("a", "c"), ("c", "a")}


def test_distance_does_not_exclude_a_partner(repo: FakeBatchRepository) -> None:
    # a は東京駅のマスで「10km以内」、far は大阪駅のマス。距離では外さない（設計判断 146）
    repo.add_candidate("a", cell_lat=1784, cell_lng=5590, max_distance_km=10)
    add_man(repo, "far", cell_lat=1735, cell_lng=5419, prefecture="27")
    batch, _, _ = make_batch(repo)
    assert batch.run().created_sessions == 1
    assert repo.session_between("a", "far") is not None


def test_picks_ignore_the_distance_and_area(repo: FakeBatchRepository) -> None:
    # 選んだお相手とも、距離と居住地にかかわらず話す（設計判断 122・146）
    repo.add_candidate("a", cell_lat=1784, cell_lng=5590, max_distance_km=10)
    add_man(repo, "far", cell_lat=1735, cell_lng=5419, prefecture="27")
    repo.add_pick("a", "far")
    batch, _, _ = make_batch(repo)
    report = batch.run()

    assert report.picked_sessions == 1
    assert repo.session_between("a", "far") is not None


def test_picks_that_cannot_be_talked_are_skipped(repo: FakeBatchRepository) -> None:
    repo.add_candidate("a")
    add_man(repo, "hidden")  # さがすに出なくなった
    add_man(repo, "blocked")  # a をブロックした
    add_man(repo, "old", birth_date="1970-01-01")  # a の希望する年齢の外（条件が合わなくなった）
    add_man(repo, "talked")  # もう a と会話した
    repo.not_discoverable.add("hidden")
    repo.blocks.add(("blocked", "a"))
    repo.add_session("a", "talked", status="done")
    for target in ("away", "hidden", "blocked", "old", "talked"):  # away は今夜の対象でない
        repo.add_pick("a", target)
    batch, _, _ = make_batch(repo)

    report = batch.run()

    assert (report.picked_sessions, report.skipped_picks) == (0, 5)
    assert {p["status"] for p in repo.picks} == {"skipped"}
    assert {p["session_id"] for p in repo.picks} == {None}
    assert repo.session_between("a", "blocked") is None
    # さがすに出なくなった人も、毎晩のAIマッチングは続く（選んだ記録とは結び付けない）
    assert repo.session_between("a", "hidden") is not None


def test_each_target_gets_a_few_picked_sessions_per_night(repo: FakeBatchRepository) -> None:
    repo.add_candidate("w")
    for n in range(1, 6):
        add_man(repo, f"m{n}")
    # 古い順に3件まで。4件目は翌晩に回すが、7日を過ぎていたら閉じる。5件目は翌晩に回す
    for n, created in [(1, "11-14"), (2, "11-14"), (3, "11-15"), (4, "11-16"), (5, "11-23")]:
        repo.add_pick(f"m{n}", "w", created_at=f"2026-{created}T12:00:00+09:00")
    batch, _, _ = make_batch(repo, batch_pick_target_limit=3)

    report = batch.run()

    assert report.picked_sessions == 3
    assert [repo.pick(f"m{n}", "w")["status"] for n in range(1, 6)] == [
        "scheduled",
        "scheduled",
        "scheduled",
        "skipped",
        "queued",
    ]


def test_picks_wait_while_the_target_has_too_many_pending_matches(
    repo: FakeBatchRepository,
) -> None:
    # 選ばれた人の返事待ちが上限なら、今夜は話さずに翌晩へ回す（設計判断 124）
    repo.add_candidate("w", pending_proposals=5)
    add_man(repo, "m")
    repo.add_pick("m", "w")

    report = batch_run(repo)

    assert (report.picked_sessions, report.skipped_picks) == (0, 0)
    assert repo.pick("m", "w")["status"] == "queued"
    assert repo.session_between("m", "w") is None


def test_a_picker_with_many_pending_matches_can_still_pick(repo: FakeBatchRepository) -> None:
    # 選んだ本人は、自分で選んだので返事待ちが上限でも話す。毎晩の会話は作らない（設計判断 124）
    repo.add_candidate("w")
    repo.add_candidate("x")
    add_man(repo, "m", pending_proposals=5)
    repo.add_pick("m", "w")

    report = batch_run(repo)

    assert report.picked_sessions == 1
    assert repo.session_between("m", "w") is not None
    assert repo.session_between("m", "x") is None


def test_mutual_picks_share_one_session(repo: FakeBatchRepository) -> None:
    one_session_per_night(repo)
    repo.add_candidate("a")
    add_man(repo, "b")
    repo.add_pick("a", "b")
    repo.add_pick("b", "a", created_at="2026-11-24T11:00:00+09:00")
    batch, _, _ = make_batch(repo)

    report = batch.run()

    assert (report.picked_sessions, report.created_sessions) == (1, 0)
    session = repo.session_between("a", "b")
    assert session is not None
    assert {p["session_id"] for p in repo.picks} == {session["id"]}
    assert {p["status"] for p in repo.picks} == {"scheduled"}


def test_discover_lists_are_rebuilt_without_tonights_pairs(repo: FakeBatchRepository) -> None:
    one_session_per_night(repo)
    repo.add_candidate("a")
    repo.add_candidate("a2", style={"interests": ["games"]})
    add_man(repo, "b")
    add_man(repo, "c")
    batch, _, _ = make_batch(repo)

    report = batch.run()

    # 今夜の会話：a と b、a2 と c（枠は1件）。今夜会話する組は、一覧の候補に入らない
    assert repo.session_between("a", "b") and repo.session_between("a2", "c")
    assert repo.discover_lists == {"a": ["c"], "a2": ["b"], "b": ["a2"], "c": ["a"]}
    assert repo.discover_run_date == NOW.date()
    assert report.discover_lists == 4


def test_discover_lists_can_be_turned_off(repo: FakeBatchRepository) -> None:
    repo.add_candidate("a")
    add_man(repo, "b")
    batch, _, _ = make_batch(repo, batch_discover_size=0)

    report = batch.run()

    assert report.discover_lists == 0 and repo.discover_run_date is None


def test_prelaunch_leaves_picks_and_lists_alone(repo: FakeBatchRepository) -> None:
    repo.settings["service_phase"] = "prelaunch"
    repo.add_candidate("a")
    add_man(repo, "b")
    repo.add_pick("a", "b")
    batch, _, _ = make_batch(repo)

    batch.run()

    assert repo.pick("a", "b")["status"] == "queued"
    assert repo.discover_run_date is None


def test_a_failure_in_picks_does_not_stop_the_nightly_matching(repo: FakeBatchRepository) -> None:
    repo.add_candidate("a")
    add_man(repo, "b")
    repo.fail_picks = True
    batch, _, _ = make_batch(repo)

    report = batch.run()

    assert report.errors == ["picks: RuntimeError"]
    assert report.created_sessions == 1 and report.matched_pairs == 1
    assert repo.discover_lists == {"a": [], "b": []}


# ---------------------------------------------------------------------------------------------
# 事前登録の間の挙動テスト（設計判断 141）
# ---------------------------------------------------------------------------------------------


def prepare_test_night(repo: FakeBatchRepository) -> None:
    """本物の利用者2人と、架空の女性 f1・架空の男性 f2・テスト用アカウントの男性 t1。

    挙動テストはオン。
    """
    repo.add_candidate("a")
    add_man(repo, "b")
    repo.add_test_candidate("f1")
    repo.add_test_candidate("f2", gender="male", seeking_gender="female", birth_date="1990-01-01")
    repo.add_test_candidate(
        "t1", agent=False, gender="male", seeking_gender="female", birth_date="1991-02-02"
    )
    repo.settings["service_phase"] = "prelaunch"
    repo.settings["test_matching"] = True


def test_prelaunch_test_night_pairs_only_test_accounts(repo: FakeBatchRepository) -> None:
    prepare_test_night(repo)

    report = batch_run(repo)

    assert report.phase == "prelaunch" and report.test_only
    assert report.candidates == 3
    pairs = {frozenset((s["user_a"], s["user_b"])) for s in repo.sessions}
    assert pairs == {pair("f1", "f2"), pair("f1", "t1")}
    # 本物の利用者は、事前登録のあいだは組まない（テストの対象とも組まない）
    assert repo.session_between("a", "b") is None
    assert repo.discover_run_date is None


def test_prelaunch_without_the_test_switch_does_nothing(repo: FakeBatchRepository) -> None:
    prepare_test_night(repo)
    repo.settings["test_matching"] = False

    report = batch_run(repo)

    assert not report.test_only
    assert repo.sessions == []


@pytest.mark.parametrize("phase", ["beta", "live"])
def test_the_test_switch_does_nothing_after_prelaunch(
    repo: FakeBatchRepository, phase: str
) -> None:
    # β版からは本物の利用者だけで動く（テストの対象は候補に入らない）
    prepare_test_night(repo)
    repo.settings["service_phase"] = phase

    report = batch_run(repo)

    assert not report.test_only
    assert {frozenset((s["user_a"], s["user_b"])) for s in repo.sessions} == {pair("a", "b")}
    assert report.test_agent_likes == report.test_agent_passes == 0


def test_test_agents_answer_their_ai_matches(
    repo: FakeBatchRepository, monkeypatch: pytest.MonkeyPatch
) -> None:
    import sakini_worker.batch as batch_module

    monkeypatch.setattr(batch_module, "TEST_AGENT_LIKE_RATE", 1.0)
    prepare_test_night(repo)

    report = batch_run(repo)

    # 架空の利用者の分（f1→f2・f2→f1・f1→t1）は返事をし、テスト用アカウントの分は本人が返す
    answered = [p for p in repo.proposals if p["status"] != "pending"]
    assert {(p["user_id"], p["counterpart_id"]) for p in answered} == {
        ("f1", "f2"),
        ("f2", "f1"),
        ("f1", "t1"),
    }
    assert all(3 <= p["likeness_rating"] <= 5 for p in answered)
    assert (report.test_agent_likes, report.test_agent_passes) == (3, 0)
    # 架空どうしは双方が「いいね」で本マッチング。テスト用アカウントとは、本人の返事を待つ
    assert report.test_agent_matches == 1 and repo.matches == [("f2", "f1")]
    pending = [p for p in repo.proposals if p["status"] == "pending"]
    assert [(p["user_id"], p["counterpart_id"]) for p in pending] == [("t1", "f1")]

    # テスト用アカウントが後から「いいね」すると、本番と同じく本マッチングになる
    result = repo.respond_to_proposal(pending[0]["proposal_id"], "t1", True, 4)
    assert result is not None and result["match_id"] is not None


def test_test_agents_can_pass(repo: FakeBatchRepository, monkeypatch: pytest.MonkeyPatch) -> None:
    import sakini_worker.batch as batch_module

    monkeypatch.setattr(batch_module, "TEST_AGENT_LIKE_RATE", 0.0)
    prepare_test_night(repo)

    report = batch_run(repo)

    assert (report.test_agent_likes, report.test_agent_passes) == (0, 3)
    assert report.test_agent_matches == 0 and repo.matches == []


def test_test_night_leaves_other_queued_sessions_alone(repo: FakeBatchRepository) -> None:
    # 挙動テストの晩は、テストの対象しか見ないので、ほかの人の会話を取り消さない
    prepare_test_night(repo)
    left = repo.add_session("a", "b")

    report = batch_run(repo)

    assert report.removed_sessions == 0
    assert left["status"] == "queued"
