"""日次バッチ（候補選定 → AIマッチング → 数晩の AI どうしの会話 → AIの感想。設計判断 197）。

DB と LLM は偽物に差し替える。バッチは毎晩1時に動き、その晩の発言を、
その日の6時から翌1時までに見せる。
"""

from datetime import datetime, timedelta
from itertools import pairwise

import anthropic
import httpx
import pytest

from sakini_worker.batch import JST, BatchReport, DailyMatchingBatch
from sakini_worker.config import Settings
from sakini_worker.engine import (
    Judgment,
    NightConfig,
    NightResult,
    PersonaInput,
    SpeakerConcern,
    Turn,
)
from sakini_worker.engine.base import (
    NOTIFY_ONLY_CONCERNS,
    Concern,
    check_night_history,
    speaker_of,
)
from sakini_worker.notify import ConsoleNotifier
from sakini_worker.persona import PersonaGenerator, TemplatePersonaGenerator

from .fakes import BATCH_NOW, FakeBatchRepository

NOW = BATCH_NOW  # 2026-11-24 1:00（日本時間）
API_REQUEST = httpx.Request("POST", "https://api.anthropic.com/v1/messages")


def jst(day: int, hour: int, minute: int = 0) -> datetime:
    """2026年11月 day 日の hour 時（日本時間）。"""
    return datetime(2026, 11, day, hour, minute, tzinfo=JST)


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


def pair(x: str, y: str) -> frozenset[str]:
    return frozenset((x, y))


class ScriptedEngine:
    """組ごと・晩ごとに、判定・失敗・連絡先の混入・安全の確かめの結果を決めておける会話エンジン。"""

    name = "scripted"
    version = "1.0.0"
    talk_version = "1.0.0+talk-v1"

    def __init__(
        self,
        decisions: dict[frozenset[str], tuple[str, str]] | None = None,
        tokens: int = 1000,
        fail: set | None = None,
        unsafe: set | None = None,
        api_down: bool = False,
        judgments: dict[frozenset[str], tuple[Judgment, Judgment]] | None = None,
        api_error: anthropic.APIError | None = None,
        reviews: dict[tuple[frozenset[str], int], list[SpeakerConcern]] | None = None,
    ) -> None:
        self.decisions = decisions or {}
        self.judgments = judgments or {}
        # その晩の安全の確かめで見つかる内容（(組, 何晩目) → 見つかった内容）
        self.reviews = reviews or {}
        self.tokens = tokens
        # 失敗する組・連絡先が混じる組（組だけなら毎晩、(組, 何晩目) ならその晩だけ）
        self.fail = fail or set()
        self.unsafe = unsafe or set()
        self.api_down = api_down
        self.api_error = api_error  # api_down のときに起きる例外（既定は接続できない）
        self.calls: list[tuple[PersonaInput, PersonaInput, list[Turn], NightConfig]] = []

    def run(self, a: PersonaInput, b: PersonaInput, cfg: object) -> object:
        raise AssertionError("日次バッチは1晩ずつ話す（talk_night）")

    def talk_night(
        self, a: PersonaInput, b: PersonaInput, history: list[Turn], cfg: NightConfig
    ) -> NightResult:
        check_night_history(history, cfg)  # 前の晩までの発言を、全部そのまま渡している
        self.calls.append((a, b, list(history), cfg))
        key = pair(a.user_id, b.user_id)
        if self.api_down:
            # Claude API が使えない（LangGraph の中で起きても、元の例外が残る）
            raise RuntimeError("graph failed") from (
                self.api_error or anthropic.APIConnectionError(request=API_REQUEST)
            )
        if key in self.fail or (key, cfg.day) in self.fail:
            raise RuntimeError("LLM is unavailable")
        start = (cfg.day - 1) * cfg.turns
        messages = [
            Turn(t, speaker_of(t), f"{cfg.day}日目の{t + 1}番目の発言")
            for t in range(start, start + cfg.turns)
        ]
        if key in self.unsafe or (key, cfg.day) in self.unsafe:
            messages[0] = Turn(start, "a", "よければ 090-1234-5678 に電話してください")
        concerns = list(self.reviews.get((key, cfg.day), []))
        judgment_a = judgment_b = None
        # 最後の晩の判定は、安全の確かめで見せてはいけない内容が見つからなかったときだけ作る
        blocked = any(c.category not in NOTIFY_ONLY_CONCERNS for c in concerns)
        if cfg.final and not blocked:
            da, db = self.decisions.get(key, ("ok", "ok"))
            judgment_a, judgment_b = self.judgments.get(
                key,
                (
                    Judgment(da, 0.8 if da == "ok" else 0.2, ["話が広がった"]),
                    Judgment(db, 0.7 if db == "ok" else 0.3, ["価値観が近い"]),
                ),
            )
        return NightResult(
            messages=messages,
            concerns=concerns,
            judgment_a=judgment_a,
            judgment_b=judgment_b,
            token_usage={
                "input_tokens": self.tokens - 100,
                "output_tokens": 100,
                "total_tokens": self.tokens,
            },
        )


@pytest.fixture
def repo() -> FakeBatchRepository:
    return FakeBatchRepository()


def make_batch(
    repo: FakeBatchRepository,
    engine: ScriptedEngine | None = None,
    persona_generator: PersonaGenerator | None = None,
    **settings,
) -> tuple[DailyMatchingBatch, ScriptedEngine, ConsoleNotifier]:
    engine = engine or ScriptedEngine()
    notifier = ConsoleNotifier()
    defaults = {
        "batch_concurrency": 2,
        "batch_max_attempts": 2,
        "batch_night_token_estimate": 1000,
        "mail_operator_to": "ops@example.com",
        "site_url": "https://sakini.example",
    }
    cfg = Settings(_env_file=None, **{**defaults, **settings})
    batch = DailyMatchingBatch(
        repo, engine, notifier, cfg, now=lambda: repo.now, persona_generator=persona_generator
    )
    return batch, engine, notifier


def batch_run(repo: FakeBatchRepository, **settings) -> BatchReport:
    batch, _, _ = make_batch(repo, **settings)
    return batch.run()


def run_night(
    repo: FakeBatchRepository, nights_later: int, engine: ScriptedEngine | None = None, **settings
) -> tuple[BatchReport, ConsoleNotifier]:
    """nights_later 晩あとの1時に、日次バッチを動かす。"""
    repo.now = NOW + timedelta(days=nights_later)
    batch, _, notifier = make_batch(repo, engine, **settings)
    return batch.run(), notifier


def add_man(repo: FakeBatchRepository, user_id: str, **overrides) -> None:
    overrides.setdefault("gender", "male")
    overrides.setdefault("seeking_gender", "female")
    overrides.setdefault("birth_date", "1992-06-10")
    repo.add_candidate(user_id, **overrides)


def sessions_of(repo: FakeBatchRepository, user_id: str) -> int:
    return sum(1 for s in repo.sessions if user_id in (s["user_a"], s["user_b"]))


def shown_until(session: dict) -> datetime:
    """いま見えている（見せる時刻が決まった）最後の発言の時刻。"""
    return max(m["visible_at"] for m in session["messages"] if m["visible_at"])


# ------------------------------------------------------------------ 数晩の会話


def test_first_night_starts_the_ai_match_shown_from_the_first_message(
    repo: FakeBatchRepository,
) -> None:
    repo.add_candidate("a", display_name="ひより")
    add_man(repo, "b", display_name="みなと")
    batch, engine, notifier = make_batch(repo)

    report = batch.run()

    assert report.engine == "scripted/1.0.0+talk-v1"
    assert (report.created_sessions, report.queued_sessions) == (1, 1)
    assert (report.saved_nights, report.started_talks, report.finished_talks) == (1, 1, 0)
    session = repo.session_between("a", "b")
    assert session is not None
    assert (session["status"], session["days_done"]) == ("talking", 1)
    assert (session["talk_days"], session["turns_per_day"]) == (3, 6)
    assert session["run_date"] == session["last_talk_on"] == session["talk_started_on"]
    assert session["run_date"] == "2026-11-24"
    assert (session["engine_name"], session["engine_version"]) == ("scripted", "1.0.0+talk-v1")
    assert session["persona_a_id"] == f"persona-{session['user_a']}"
    assert session["judgments"] == []  # AIの感想は最後の晩に
    assert session["token_usage"]["total_tokens"] == report.tokens_used == 1000

    # 1晩目の6発言を、その日の6時から翌1時までに、10分以上あけて見せる
    assert [m["turn"] for m in session["messages"]] == list(range(6))
    times = [m["visible_at"] for m in session["messages"]]
    assert times == sorted(times)
    assert jst(24, 6) <= times[0] and times[-1] < jst(25, 1)
    assert all(later - earlier >= timedelta(minutes=10) for earlier, later in pairwise(times))

    # 2人に AIマッチングを作り、最初の発言が見えたときから見せる。いいねは2晩目の6時から。
    # 返事の期限は、最後の晩の終わり（11/27 1時）から72時間の見込み
    proposals = repo.proposals_of(session)
    assert {p["user_id"] for p in proposals} == {"a", "b"}
    assert all(p["opens_at"] == times[0] for p in proposals)
    assert all(p["likes_from"] == jst(25, 6) for p in proposals)
    assert all(p["expires_at"] == jst(27, 1) + timedelta(hours=72) for p in proposals)
    # 本人への知らせは、10分ごとのジョブが見える時刻を過ぎてから送る（このバッチでは送らない）
    assert notifier.sent == []

    # 会話エンジンには、プロフィールの性別・年齢・居住地を重ねた条件と、1晩目の決まりが渡る
    [(a_input, b_input, history, cfg)] = engine.calls
    woman = a_input if a_input.user_id == "a" else b_input
    assert woman.hard_constraints["gender"] == "female"
    assert woman.hard_constraints["age"] == 31
    assert woman.hard_constraints["prefecture"] == "13"
    assert history == []
    assert (cfg.day, cfg.talk_days, cfg.turns, cfg.final) == (1, 3, 6, False)


def test_the_talk_goes_on_for_three_nights_and_ends_with_the_ai_impressions(
    repo: FakeBatchRepository,
) -> None:
    repo.add_candidate("a")
    add_man(repo, "b")
    # A の AI は「会わない方がよい」と判定する
    # （判定で AIマッチングを止めない。AIの感想として見せる）
    engine = ScriptedEngine(decisions={pair("a", "b"): ("ng", "ok")})

    run_night(repo, 0, engine)
    session = repo.session_between("a", "b")
    assert session is not None
    first_night_end = shown_until(session)

    second, _ = run_night(repo, 1, engine)

    assert (second.created_sessions, second.talks_to_continue) == (0, 1)
    assert (second.saved_nights, second.started_talks, second.finished_talks) == (1, 0, 0)
    assert (session["status"], session["days_done"]) == ("talking", 2)
    assert (session["talk_started_on"], session["last_talk_on"]) == ("2026-11-24", "2026-11-25")
    # 2晩目は、1晩目の6発言に続けて話し、その日の6時から翌1時までに見せる
    _, _, history, cfg = engine.calls[1]
    assert [t.turn for t in history] == list(range(6))
    assert (cfg.day, cfg.final) == (2, False)
    night2 = [m for m in session["messages"] if m["day"] == 2]
    assert [m["turn"] for m in night2] == list(range(6, 12))
    assert jst(25, 6) <= night2[0]["visible_at"] and night2[-1]["visible_at"] < jst(26, 1)
    assert night2[0]["visible_at"] - first_night_end >= timedelta(minutes=10)
    assert all(p["status"] == "pending" for p in repo.proposals_of(session))

    third, _ = run_night(repo, 2, engine)

    assert (third.saved_nights, third.finished_talks) == (1, 1)
    assert third.tokens_used == 1000  # その晩に使ったトークンだけを数える
    assert (session["status"], session["ended_reason"], session["days_done"]) == (
        "done",
        "completed",
        3,
    )
    _, _, history, cfg = engine.calls[2]
    assert len(history) == 12 and (cfg.day, cfg.final) == (3, True)
    end = shown_until(session)
    assert jst(26, 6) <= end < jst(27, 1)
    # 最後の晩に2人の AI の判定（AIの感想）を残し、最後の発言が見えたときから見せる。
    # 返事の期限は、会話の終わりから72時間
    assert [(j["side"], j["decision"]) for j in session["judgments"]] == [("a", "ng"), ("b", "ok")]
    assert all(j["visible_at"] == end for j in session["judgments"])
    for p in repo.proposals_of(session):
        assert (p["status"], p["talk_ends_at"], p["compatibility"]) == ("pending", end, 0.45)
        assert p["expires_at"] == end + timedelta(hours=72)

    # 話し終えた会話は、もう続けない
    fourth, _ = run_night(repo, 3, engine)
    assert fourth.talks_to_continue == 0 and len(engine.calls) == 3


def test_reveal_times_follow_the_operator_setting(repo: FakeBatchRepository) -> None:
    # 発言の間を30分以上あけ、全部を夜（19時から）に見せる
    repo.settings["talk_schedule"] = {"min_gap_minutes": 30, "evening_share": 1}
    repo.add_candidate("a")
    add_man(repo, "b")

    batch_run(repo)

    session = repo.session_between("a", "b")
    assert session is not None
    times = [m["visible_at"] for m in session["messages"]]
    assert jst(24, 19) <= times[0] and times[-1] < jst(25, 1)
    assert all(later - earlier >= timedelta(minutes=30) for earlier, later in pairwise(times))


def test_a_late_run_shows_the_night_from_now_on(repo: FakeBatchRepository) -> None:
    # バッチが遅れて20時に動いたら、その晩の発言は、いまから翌1時までに見せる
    repo.now = jst(24, 20)
    repo.add_candidate("a")
    add_man(repo, "b")

    batch, _, _ = make_batch(repo)
    batch.run()

    session = repo.session_between("a", "b")
    assert session is not None
    times = [m["visible_at"] for m in session["messages"]]
    assert jst(24, 20) <= times[0] and times[-1] < jst(25, 1)


def test_continuing_nights_record_the_engine_that_talked(repo: FakeBatchRepository) -> None:
    repo.add_candidate("a")
    add_man(repo, "b")
    run_night(repo, 0, ScriptedEngine())
    newer = ScriptedEngine()
    newer.talk_version = "1.1.0+talk-v1"

    run_night(repo, 1, newer)

    session = repo.session_between("a", "b")
    assert session is not None
    assert session["engine_version"] == "1.1.0+talk-v1"


def test_people_taking_a_break_still_finish_their_talks(repo: FakeBatchRepository) -> None:
    repo.add_candidate("a")
    add_man(repo, "b")
    engine = ScriptedEngine()
    run_night(repo, 0, engine)
    repo.stop_candidate("b")  # お休み中（新しい AIマッチングは止まる）
    repo.add_candidate("c")

    report, _ = run_night(repo, 1, engine)

    assert (report.talks_to_continue, report.saved_nights) == (1, 1)
    session = repo.session_between("a", "b")
    assert session is not None and session["days_done"] == 2
    assert repo.session_between("b", "c") is None


def test_a_talk_ends_at_what_was_shown_when_someone_can_no_longer_continue(
    repo: FakeBatchRepository,
) -> None:
    repo.add_candidate("a")
    add_man(repo, "b")
    engine = ScriptedEngine()
    run_night(repo, 0, engine)
    session = repo.session_between("a", "b")
    assert session is not None
    shown = shown_until(session)
    repo.unavailable.add("b")  # 利用停止・退会・本人確認のやり直し中など

    report, notifier = run_night(repo, 1, engine)

    assert (report.unavailable_talks, report.talks_to_continue, report.saved_nights) == (1, 0, 0)
    assert len(engine.calls) == 1
    assert (session["status"], session["ended_reason"]) == ("done", "unavailable")
    # 返事を待っている AIマッチングは期限切れにする（理由は本人に見せない）
    for p in repo.proposals_of(session):
        assert (p["status"], p["talk_ends_at"]) == ("expired", shown)
    assert notifier.sent == []


def test_turning_off_auto_matching_stops_only_the_nightly_pairing(
    repo: FakeBatchRepository,
) -> None:
    # 毎晩の自動のAIマッチングを止めた人は、新しく組まない。さがすで選ばれた会話と、
    # 途中の会話は続く（設計判断 197）
    repo.add_candidate("w")
    add_man(repo, "m1")
    engine = ScriptedEngine()
    run_night(repo, 0, engine)  # w と m1 の会話が始まる
    repo.people["w"]["auto_matching"] = False  # 候補の行と同じもの
    add_man(repo, "m2")
    add_man(repo, "m3")
    repo.add_pick("m3", "w")

    report, _ = run_night(repo, 1, engine)

    assert report.auto_matching_off == 1
    assert report.created_sessions == 0
    assert repo.session_between("w", "m2") is None
    assert report.picked_sessions == 1
    picked = repo.session_between("w", "m3")
    assert picked is not None and picked["status"] == "talking"
    talking = repo.session_between("w", "m1")
    assert talking is not None and talking["days_done"] == 2


def test_continuing_talks_go_before_new_ones(repo: FakeBatchRepository) -> None:
    repo.add_candidate("a")
    add_man(repo, "b")
    engine = ScriptedEngine()
    run_night(repo, 0, engine)
    repo.add_candidate("c")
    add_man(repo, "d")
    repo.settings["daily_token_limit"] = 1000

    report, _ = run_night(repo, 1, engine, batch_concurrency=1)

    # 上限まで1晩分。続きの晩（a と b の2晩目）を先に話し、新しい会話は翌日へ回す
    assert (report.talks_to_continue, report.created_sessions) == (1, 3)
    assert (report.saved_nights, report.deferred) == (1, 3)
    _, _, _, cfg = engine.calls[-1]
    assert cfg.day == 2


def test_continuing_talks_do_not_use_the_nightly_quota(repo: FakeBatchRepository) -> None:
    add_man(repo, "b")
    repo.add_candidate("x1")
    repo.add_candidate("x2")
    engine = ScriptedEngine()
    run_night(repo, 0, engine)  # b と x1・x2 の会話が始まる（1晩2組）
    repo.add_candidate("y1")
    run_night(repo, 1, engine)  # 2晩目を話し、y1 と新しく組む
    repo.add_candidate("y2")

    # 同じ晩にもう一度動かしても、続きの晩の会話は枠に数えない（今日新しく始めたのは y1 だけ）
    report, _ = run_night(repo, 1, engine)

    assert report.created_sessions == 1
    assert repo.session_between("b", "y2") is not None


def test_a_block_before_the_first_night_is_saved_stops_the_talk(
    repo: FakeBatchRepository,
) -> None:
    repo.add_candidate("a")
    add_man(repo, "b")
    session = repo.add_session("a", "b")  # 前の晩に作った会話
    repo.blocks.add(("b", "a"))

    report = batch_run(repo)

    assert (report.saved_nights, report.stopped_talks) == (0, 1)
    assert (session["status"], session["ended_reason"]) == ("done", "blocked")
    assert repo.proposals == []


# ------------------------------------------------------------------ 会話に出るべきでない内容


def test_inappropriate_content_on_the_first_night_is_kept_from_both_and_reported(
    repo: FakeBatchRepository,
) -> None:
    repo.add_candidate("a")
    add_man(repo, "b")
    # その晩の安全の確かめで、B の AI の発言に勧誘と18歳未満の疑いが見つかった
    engine = ScriptedEngine(
        reviews={
            (pair("a", "b"), 1): [
                SpeakerConcern("b", "solicitation", "投資の勉強会に来ませんか"),
                SpeakerConcern("b", "minor", "高校2年生です"),
            ]
        }
    )
    batch, _, notifier = make_batch(repo, engine)

    report = batch.run()

    assert (report.saved_nights, report.started_talks, report.withheld_talks) == (0, 0, 1)
    assert (report.flagged_sessions, report.flags) == (1, {"solicitation": 1, "minor": 1})
    session = repo.session_between("a", "b")
    assert session is not None
    assert (session["status"], session["ended_reason"]) == ("done", "flagged")
    # 発言は本人に見せずに残し（運営が確かめる）、AIマッチングは作らない
    assert len(session["messages"]) == 6
    assert all(m["visible_at"] is None for m in session["messages"])
    assert repo.proposals_of(session) == []
    # 見つかった内容は、発言した側の利用者に結び付けて記録する
    assert [(f["flagged_user_id"], f["category"]) for f in repo.flags] == [
        (session["user_b"], "solicitation"),
        (session["user_b"], "minor"),
    ]
    [(to, subject, text)] = notifier.sent
    assert to == "ops@example.com"
    assert subject == "【Sakini運営】AIどうしの会話に、出るべきでない内容が見つかりました"
    assert "見つかった会話：1件" in text
    assert "内訳：勧誘・売り込み 1件、18歳未満の疑い 1件" in text
    assert (
        "その晩の発言を本人に見せずに終えました（1晩目なら、AIマッチングを作っていません）。"
        in text
    )
    assert "18歳未満の疑いは、先に確かめてください" in text
    assert "https://sakini.example/admin/conversation-flags" in text
    assert "投資の勉強会" not in text  # 運営へのメールに、発言の中身は書かない


def test_inappropriate_content_on_a_later_night_ends_the_talk_at_what_was_shown(
    repo: FakeBatchRepository,
) -> None:
    repo.add_candidate("a")
    add_man(repo, "b")
    engine = ScriptedEngine(
        reviews={(pair("a", "b"), 2): [SpeakerConcern("a", "harassment", "それは常識がないですね")]}
    )
    run_night(repo, 0, engine)
    session = repo.session_between("a", "b")
    assert session is not None
    shown = shown_until(session)

    report, notifier = run_night(repo, 1, engine)

    assert (report.withheld_talks, report.flags) == (1, {"harassment": 1})
    assert (session["status"], session["ended_reason"], session["days_done"]) == (
        "done",
        "flagged",
        2,
    )
    assert all(m["visible_at"] is None for m in session["messages"] if m["day"] == 2)
    # 見えている所（1晩目）までで終え、返事を待っている AIマッチングは期限切れにする
    # （理由は本人に見せない）
    for p in repo.proposals_of(session):
        assert (p["status"], p["talk_ends_at"]) == ("expired", shown)
    assert (
        notifier.sent[0][1] == "【Sakini運営】AIどうしの会話に、出るべきでない内容が見つかりました"
    )

    third, _ = run_night(repo, 2, engine)
    assert third.talks_to_continue == 0 and len(engine.calls) == 2


def test_solicitation_signs_are_reported_and_the_talk_goes_on(repo: FakeBatchRepository) -> None:
    repo.add_candidate("a")
    add_man(repo, "b")
    # 勧誘の前ぶれ（まだ誘っていない話）は知らせるだけ（設計判断 104）
    sign = SpeakerConcern("b", "solicitation_sign", "投資の勉強会を主宰しています")
    engine = ScriptedEngine(reviews={(pair("a", "b"), 1): [sign]})
    batch, _, notifier = make_batch(repo, engine)

    report = batch.run()

    assert (report.saved_nights, report.started_talks, report.withheld_talks) == (1, 1, 0)
    assert (report.flagged_sessions, report.flags) == (1, {"solicitation_sign": 1})
    session = repo.session_between("a", "b")
    assert session is not None and session["status"] == "talking"
    assert len(repo.proposals_of(session)) == 2
    assert [(f["flagged_user_id"], f["category"], f["excerpt"]) for f in repo.flags] == [
        (session["user_b"], "solicitation_sign", "投資の勉強会を主宰しています")
    ]
    [(_, subject, text)] = notifier.sent
    assert subject == "【Sakini運営】AIどうしの会話に、勧誘の前ぶれが見つかりました"
    assert "内訳：勧誘の前ぶれ 1件" in text
    assert "勧誘の前ぶれは知らせるだけで、会話は止めていません。" in text
    assert "見せずに終えました" not in text
    assert "投資の勉強会" not in text


def test_concerns_found_by_the_judges_on_the_last_night_also_keep_it_from_both(
    repo: FakeBatchRepository,
) -> None:
    repo.add_candidate("a")
    add_man(repo, "b")
    # 最後の晩の判定で、A の判定の AI が B の AI の発言に勧誘を見つけた
    flagged = Judgment(
        "ng",
        0.2,
        ["お相手のAIの発言に、会話に出るべきでない内容があった"],
        [Concern("solicitation", "投資の勉強会に来ませんか")],
    )
    engine = ScriptedEngine(
        judgments={pair("a", "b"): (flagged, Judgment("ok", 0.7, ["価値観が近い"]))}
    )
    for nights_later in range(2):
        run_night(repo, nights_later, engine)
    session = repo.session_between("a", "b")
    assert session is not None
    shown = shown_until(session)

    report, _ = run_night(repo, 2, engine)

    assert (report.withheld_talks, report.finished_talks) == (1, 0)
    assert report.flags == {"solicitation": 1}
    assert (session["status"], session["ended_reason"]) == ("done", "flagged")
    assert session["judgments"] == []  # AIの感想も見せない
    assert all(m["visible_at"] is None for m in session["messages"] if m["day"] == 3)
    # 判定した側の相手（B の AI）の発言として記録する
    assert [(f["flagged_user_id"], f["speaker"]) for f in repo.flags] == [(session["user_b"], "b")]
    for p in repo.proposals_of(session):
        assert (p["status"], p["talk_ends_at"], p["compatibility"]) == ("expired", shown, None)


def test_a_sign_found_by_both_the_review_and_a_judge_is_recorded_once(
    repo: FakeBatchRepository,
) -> None:
    repo.add_candidate("a")
    add_man(repo, "b")
    sign = "投資の勉強会を主宰しています"
    signed = Judgment("ok", 0.8, ["話が広がった"], [Concern("solicitation_sign", sign)])
    engine = ScriptedEngine(
        reviews={(pair("a", "b"), 3): [SpeakerConcern("b", "solicitation_sign", sign)]},
        judgments={pair("a", "b"): (signed, Judgment("ok", 0.7, ["価値観が近い"]))},
    )
    for nights_later in range(2):
        run_night(repo, nights_later, engine)

    report, notifier = run_night(repo, 2, engine)

    assert (report.finished_talks, report.flags) == (1, {"solicitation_sign": 1})
    session = repo.session_between("a", "b")
    assert session is not None
    assert (session["status"], session["ended_reason"]) == ("done", "completed")
    # 判定の分は DB が判定から記録するので、安全の確かめで重なった分は渡さない
    assert [(f["flagged_user_id"], f["category"]) for f in repo.flags] == [
        (session["user_b"], "solicitation_sign")
    ]
    assert session["judgments"][0]["concerns"] == [
        {"category": "solicitation_sign", "excerpt": sign}
    ]
    assert notifier.sent[0][1] == "【Sakini運営】AIどうしの会話に、勧誘の前ぶれが見つかりました"


# ------------------------------------------------------------------ 連絡先・失敗・やり直し


def test_contact_details_on_the_first_night_discard_the_talk(repo: FakeBatchRepository) -> None:
    repo.add_candidate("a")
    add_man(repo, "b")
    batch, _, notifier = make_batch(repo, ScriptedEngine(unsafe={pair("a", "b")}))

    report = batch.run()

    session = repo.session_between("a", "b")
    assert session is not None
    assert report.discarded == 1
    assert (session["status"], session["error"]) == ("failed", "unsafe_content")
    assert session["messages"] == []  # 発言は残さない
    # 使ったトークンは記録して数える
    assert session["token_usage"]["total_tokens"] == report.tokens_used == 1000
    assert repo.proposals == [] and notifier.sent == []


def test_contact_details_on_a_later_night_are_retried_then_the_talk_ends(
    repo: FakeBatchRepository,
) -> None:
    repo.add_candidate("a")
    add_man(repo, "b")
    engine = ScriptedEngine(unsafe={(pair("a", "b"), 2)})
    run_night(repo, 0, engine)
    session = repo.session_between("a", "b")
    assert session is not None
    shown = shown_until(session)

    report, _ = run_night(repo, 1, engine)

    # もう見えている会話があるので、捨てた晩は翌日にやり直す
    assert report.discarded == 1
    assert (session["status"], session["attempt"], session["error"]) == (
        "talking",
        1,
        "unsafe_content",
    )
    assert len(session["messages"]) == 6

    report, _ = run_night(repo, 2, engine)

    # 試した回数の上限で、見えている所までで会話を終える（返事は会話の終わりから待つ）
    assert report.discarded == 1
    assert (session["status"], session["ended_reason"]) == ("done", "failed")
    for p in repo.proposals_of(session):
        assert (p["status"], p["talk_ends_at"]) == ("pending", shown)
        assert p["expires_at"] == shown + timedelta(hours=72)


def test_a_failed_first_night_is_retried_then_given_up(repo: FakeBatchRepository) -> None:
    repo.add_candidate("a")
    add_man(repo, "b")
    engine = ScriptedEngine(fail={pair("a", "b")})

    report, _ = run_night(repo, 0, engine)
    session = repo.session_between("a", "b")
    assert session is not None
    assert (report.retry_later, session["status"], session["attempt"]) == (1, "queued", 1)
    assert "LLM is unavailable" in session["error"]

    report, _ = run_night(repo, 1, engine)
    assert (report.failed, session["status"], session["attempt"]) == (1, "failed", 2)
    assert repo.proposals == []


def test_a_failed_later_night_is_retried_then_the_talk_ends_at_what_was_shown(
    repo: FakeBatchRepository,
) -> None:
    repo.add_candidate("a")
    add_man(repo, "b")
    engine = ScriptedEngine(fail={(pair("a", "b"), 2)})
    run_night(repo, 0, engine)
    session = repo.session_between("a", "b")
    assert session is not None
    shown = shown_until(session)

    report, _ = run_night(repo, 1, engine)
    assert report.retry_later == 1
    assert (session["status"], session["attempt"], session["days_done"]) == ("talking", 1, 1)

    report, _ = run_night(repo, 2, engine)
    assert report.failed == 1
    assert (session["status"], session["ended_reason"], session["attempt"]) == (
        "done",
        "failed",
        2,
    )
    # 見えている所までで終え、返事は会話の終わりから72時間待つ（AIの感想はない）
    for p in repo.proposals_of(session):
        assert (p["status"], p["talk_ends_at"], p["compatibility"]) == ("pending", shown, None)
        assert p["expires_at"] == shown + timedelta(hours=72)


def test_sessions_left_running_by_a_crashed_run_are_resumed(repo: FakeBatchRepository) -> None:
    repo.add_candidate("a")
    add_man(repo, "b")
    stale = repo.add_session("a", "b", status="running", attempt=1, talk_days=3, turns_per_day=6)
    stale["started_at"] = NOW - timedelta(hours=3)

    report = batch_run(repo)

    assert (report.stale_sessions, report.started_talks) == (1, 1)
    assert (stale["status"], stale["days_done"], stale["attempt"]) == ("talking", 1, 0)


def test_a_night_left_running_by_a_crashed_run_is_talked_again(repo: FakeBatchRepository) -> None:
    repo.add_candidate("a")
    add_man(repo, "b")
    engine = ScriptedEngine()
    run_night(repo, 0, engine)
    session = repo.session_between("a", "b")
    assert session is not None
    # 2晩目の途中で止まり、running のまま残った
    session.update(status="running", attempt=1, started_at=NOW + timedelta(days=1, hours=-3))

    report, _ = run_night(repo, 1, engine)

    assert (report.stale_sessions, report.talks_to_continue, report.saved_nights) == (1, 1, 1)
    assert (session["status"], session["days_done"], session["attempt"]) == ("talking", 2, 0)


def test_save_failure_puts_the_session_back_in_the_queue(repo: FakeBatchRepository) -> None:
    repo.add_candidate("a")
    add_man(repo, "b")
    session = repo.add_session("a", "b")
    repo.fail_save.add(session["id"])

    report = batch_run(repo)

    assert report.retry_later == 1
    assert session["status"] == "queued"
    assert session["error"].startswith("save failed")
    assert session["token_usage"]["total_tokens"] == report.tokens_used == 1000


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


def test_a_failure_to_read_continuing_talks_does_not_stop_new_ones(
    repo: FakeBatchRepository, monkeypatch: pytest.MonkeyPatch
) -> None:
    repo.add_candidate("a")
    add_man(repo, "b")

    def broken(run_date: object, limit: int = 5000) -> list:
        raise RuntimeError("database is unavailable")

    monkeypatch.setattr(repo, "list_talks_to_continue", broken)

    report = batch_run(repo)

    assert report.errors == ["talks to continue: RuntimeError"]
    assert report.started_talks == 1


# ------------------------------------------------------------------ 毎晩の枠と上限


def test_daily_quota_counts_sessions_already_made_today(repo: FakeBatchRepository) -> None:
    add_man(repo, "b")
    for i in range(5):
        repo.add_candidate(f"a{i}")
    repo.add_candidate("past")
    repo.add_session("b", "past", status="done", run_date="2026-11-24")

    report = batch_run(repo)

    assert report.created_sessions == 1  # 1晩2組から、今日すでに1件
    assert sessions_of(repo, "b") == 2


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

    assert (sessions_of(repo, "full"), sessions_of(repo, "almost"), sessions_of(repo, "free")) == (
        0,
        1,
        2,
    )


def test_referral_ai_bonus_doubles_new_talks_per_night(repo: FakeBatchRepository) -> None:
    # 友だち紹介の特典の期間中は、1晩に始める会話が2倍（2組なら4組。設計判断 164・197）
    add_man(repo, "b")
    add_man(repo, "c")
    for i in range(8):
        repo.add_candidate(f"a{i}")
    repo.ai_bonus.add("b")

    batch_run(repo)

    # 話せる相手が8人いても4人まで。特典のない人は2人のまま
    assert (sessions_of(repo, "b"), sessions_of(repo, "c")) == (4, 2)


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

    assert (
        sessions_of(repo, "bonus_full"),
        sessions_of(repo, "bonus_almost"),
        sessions_of(repo, "almost"),
    ) == (0, 4, 1)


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
    assert (report.saved_nights, report.deferred, report.tokens_used) == (2, 2, 2000)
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

    assert report.saved_nights == 1
    assert {engine.calls[0][0].user_id, engine.calls[0][1].user_id} == {"a2", "b"}
    assert old["status"] == "talking"
    assert old["run_date"] == "2026-11-24"  # 実行した日のトークンとして数える
    assert report.deferred == 1


# ------------------------------------------------------------------ Claude API が使えないとき


def test_api_outage_defers_conversations_without_using_attempts(repo: FakeBatchRepository) -> None:
    """Claude API が使えないときは、試した回数に数えずに翌日へ回し、
    続けば残りを始めない（設計判断 86）。"""
    for i in range(3):
        repo.add_candidate(f"a{i}")
        add_man(repo, f"b{i}")
    engine = ScriptedEngine(api_down=True)
    batch, _, notifier = make_batch(repo, engine, batch_concurrency=1, batch_api_failure_limit=2)

    report = batch.run()

    created = report.created_sessions
    assert created >= 3
    # 2回続けて使えなかったので、残りは始めない
    assert (report.api_unavailable, report.deferred_for_api, report.deferred) == (2, created - 2, 0)
    assert len(engine.calls) == 2
    assert all(s["status"] == "queued" for s in repo.sessions)
    assert all(s["attempt"] == 0 for s in repo.sessions)  # 試した回数に数えない
    alerts = [m for m in notifier.sent if "Claude API が使えず" in m[1]]
    assert len(alerts) == 1
    assert alerts[0][0] == "ops@example.com"
    assert "使えずに翌日へ戻した会話：2件" in alerts[0][2]
    assert f"始めずに翌日へ回した会話：{created - 2}件" in alerts[0][2]
    assert not report.api_spend_limit_reached
    assert not [m for m in notifier.sent if "月の支払い上限" in m[1]]

    # 翌日に API が戻れば、ふだんどおり話す
    engine.api_down = False
    report, _ = run_night(repo, 1, engine, batch_concurrency=1)
    assert report.saved_nights == created
    assert report.api_unavailable == 0


def test_api_outage_on_a_later_night_keeps_the_talk_for_tomorrow(
    repo: FakeBatchRepository,
) -> None:
    repo.add_candidate("a")
    add_man(repo, "b")
    engine = ScriptedEngine()
    run_night(repo, 0, engine)
    engine.api_down = True

    report, _ = run_night(repo, 1, engine)

    session = repo.session_between("a", "b")
    assert session is not None
    assert report.api_unavailable == 1
    assert (session["status"], session["attempt"], session["days_done"]) == ("talking", 0, 1)


def test_ordinary_failures_still_use_attempts(repo: FakeBatchRepository) -> None:
    """Claude API のせいでない失敗は、これまでどおり試した回数に数え、運営には知らせない。"""
    repo.add_candidate("a")
    add_man(repo, "b")
    batch, _, notifier = make_batch(repo, ScriptedEngine(fail={pair("a", "b")}))
    report = batch.run()
    assert (report.retry_later, report.api_unavailable) == (1, 0)
    session = repo.session_between("a", "b")
    assert session is not None and session["attempt"] == 1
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
    assert session is not None
    assert (session["status"], session["attempt"]) == ("queued", 0)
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


# ------------------------------------------------------------------ あなたのAIの作り直しと段階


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
    assert picked is not None and picked["status"] == "talking"
    assert (picked["user_a"], picked["user_b"]) == ("a", "c")  # 選んだ人の AI から話しかける
    assert picked["persona_a_id"] == "persona-a" and picked["engine_name"] == "scripted"
    pick = repo.pick("a", "c")
    assert (pick["status"], pick["session_id"]) == ("scheduled", picked["id"])
    assert repo.session_between("a", "b") is not None
    assert {pair(x.user_id, y.user_id) for x, y, _, _ in engine.calls} == {
        pair("a", "b"),
        pair("a", "c"),
    }
    # 選んだお相手とも、同じく AIマッチングになり、数晩話す
    assert {(p["user_id"], p["counterpart_id"]) for p in repo.proposals_of(picked)} == {
        ("a", "c"),
        ("c", "a"),
    }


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
    assert report.created_sessions == 1 and report.started_talks == 1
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
    pairs = {pair(s["user_a"], s["user_b"]) for s in repo.sessions}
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
    assert {pair(s["user_a"], s["user_b"]) for s in repo.sessions} == {pair("a", "b")}
    assert report.test_agent_likes == report.test_agent_passes == 0


def test_test_agents_answer_once_likes_open(
    repo: FakeBatchRepository, monkeypatch: pytest.MonkeyPatch
) -> None:
    import sakini_worker.batch as batch_module

    monkeypatch.setattr(batch_module, "TEST_AGENT_LIKE_RATE", 1.0)
    prepare_test_night(repo)
    engine = ScriptedEngine()

    first, _ = run_night(repo, 0, engine)
    second, _ = run_night(repo, 1, engine)
    # 2晩目の1時は、いいねを受け付け始める前（2晩目の6時から）なので、まだ返事をしない
    assert first.test_agent_likes == second.test_agent_likes == 0

    third, _ = run_night(repo, 2, engine)

    # 架空の利用者の分（f1→f2・f2→f1・f1→t1）は返事をし、テスト用アカウントの分は本人が返す
    answered = [p for p in repo.proposals if p["status"] != "pending"]
    assert {(p["user_id"], p["counterpart_id"]) for p in answered} == {
        ("f1", "f2"),
        ("f2", "f1"),
        ("f1", "t1"),
    }
    assert all(3 <= p["likeness_rating"] <= 5 for p in answered)
    assert (third.test_agent_likes, third.test_agent_passes) == (3, 0)
    # 架空どうしは双方が「いいね」で本マッチングになり、AI どうしの会話は今夜から話さない
    assert third.test_agent_matches == 1
    assert {pair(*m) for m in repo.matches} == {pair("f1", "f2")}
    matched = repo.session_between("f1", "f2")
    assert matched is not None
    assert (matched["status"], matched["ended_reason"], matched["days_done"]) == (
        "done",
        "matched",
        2,
    )
    # テスト用アカウントとの会話は、最後の晩まで話す
    with_tester = repo.session_between("f1", "t1")
    assert with_tester is not None and with_tester["ended_reason"] == "completed"
    pending = [p for p in repo.proposals if p["status"] == "pending"]
    assert [(p["user_id"], p["counterpart_id"]) for p in pending] == [("t1", "f1")]

    # テスト用アカウントが後から「いいね」すると、本番と同じく本マッチングになる
    repo.now = NOW + timedelta(days=3, hours=12)
    result = repo.respond_to_proposal(pending[0]["proposal_id"], "t1", True, 4)
    assert result is not None and result["match_id"] is not None


def test_test_agents_can_pass(repo: FakeBatchRepository, monkeypatch: pytest.MonkeyPatch) -> None:
    import sakini_worker.batch as batch_module

    monkeypatch.setattr(batch_module, "TEST_AGENT_LIKE_RATE", 0.0)
    prepare_test_night(repo)
    engine = ScriptedEngine()

    for nights_later in range(2):
        run_night(repo, nights_later, engine)
    report, _ = run_night(repo, 2, engine)

    assert (report.test_agent_likes, report.test_agent_passes) == (0, 3)
    assert report.test_agent_matches == 0 and repo.matches == []
    # 見送っても、AI どうしの会話は最後まで続く（見送ったことはお相手に伝えない）
    talk = repo.session_between("f1", "f2")
    assert talk is not None and talk["ended_reason"] == "completed"


def test_test_night_leaves_other_queued_sessions_alone(repo: FakeBatchRepository) -> None:
    # 挙動テストの晩は、テストの対象しか見ないので、ほかの人の会話を取り消さない
    prepare_test_night(repo)
    left = repo.add_session("a", "b")

    report = batch_run(repo)

    assert report.removed_sessions == 0
    assert left["status"] == "queued"


def test_test_nights_leave_talks_of_real_users_alone(repo: FakeBatchRepository) -> None:
    # 本物の利用者どうしの途中の会話（β版の晩に始めたものなど）は、挙動テストの晩には続けない
    prepare_test_night(repo)
    repo.settings["service_phase"] = "beta"
    engine = ScriptedEngine()
    run_night(repo, 0, engine)  # β版の晩：a と b の会話が始まる
    real = repo.session_between("a", "b")
    assert real is not None
    repo.settings["service_phase"] = "prelaunch"

    report, _ = run_night(repo, 1, engine)

    assert report.test_only and report.talks_to_continue == 0
    assert (real["status"], real["days_done"]) == ("talking", 1)
