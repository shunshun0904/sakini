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
    ) -> None:
        self.decisions = decisions or {}
        self.judgments = judgments or {}
        self.tokens = tokens
        self.fail = fail or set()
        self.unsafe = unsafe or set()
        self.api_down = api_down
        self.calls: list[tuple[PersonaInput, PersonaInput, EngineConfig]] = []

    def run(self, a: PersonaInput, b: PersonaInput, cfg: EngineConfig) -> SessionResult:
        self.calls.append((a, b, cfg))
        key = frozenset((a.user_id, b.user_id))
        if self.api_down:
            # Claude API に接続できない（LangGraph の中で起きても、元の例外が残る）
            raise RuntimeError("graph failed") from anthropic.APIConnectionError(
                request=httpx.Request("POST", "https://api.anthropic.com/v1/messages")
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


def test_no_persona_refresh_during_prelaunch(repo: FakeBatchRepository) -> None:
    repo.add_user("a")
    repo.stale_personas = ["a"]
    repo.settings["service_phase"] = "prelaunch"
    batch, _, _ = make_batch(repo, persona_generator=TemplatePersonaGenerator())

    assert batch.run().refreshed_personas == 0
    assert repo.personas == []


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


def test_referral_ai_bonus_adds_one_conversation_per_night(repo: FakeBatchRepository) -> None:
    add_man(repo, "b")
    for i in range(6):
        repo.add_candidate(f"a{i}")
    repo.ai_bonus.add("b")  # 友だち紹介の特典の期間中

    batch_run(repo)

    assert sum(1 for s in repo.sessions if "b" in (s["user_a"], s["user_b"])) == 4  # K=3 に1回足す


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
