import { TERMS_VERSION } from "@sakini/shared";
import { loadHome, summarizeHome, type MatchRow, type ProposalRow } from "./home";
import type { AppSupabase } from "./supabase";

const NOW = new Date("2026-11-24T12:00:00Z"); // 日本時間 21:00
/** ログインした利用者（メールアドレスあり） */
const USER = { id: "u1", email: "u1@example.com" };

function proposal(overrides: Partial<ProposalRow>): ProposalRow {
  return {
    counterpart_age: 30,
    counterpart_id: "u2",
    counterpart_interests: [],
    counterpart_name: "あやね",
    counterpart_prefecture: "13",
    created_at: "2026-11-24T00:00:00Z",
    expires_at: "2026-11-27T00:00:00Z",
    match_id: null as unknown as string,
    match_status: null as unknown as MatchRow["status"],
    my_reasons: [],
    compatibility: 0.8,
    distance_band: null as unknown as ProposalRow["distance_band"],
    proposal_id: "p1",
    status: "pending",
    likes_from: null as unknown as string,
    talk_ends_at: null as unknown as string,
    talk_day: null as unknown as number,
    talk_days: null as unknown as number,
    talk_next_at: null as unknown as string,
    talk_status: "legacy",
    ...overrides,
  };
}

function match(overrides: Partial<MatchRow>): MatchRow {
  return {
    counterpart_id: "u3",
    counterpart_name: "けんた",
    created_at: "2026-11-20T00:00:00Z",
    last_message: null as unknown as string,
    last_message_at: null as unknown as string,
    match_id: "m1",
    status: "active",
    unread_count: 0,
    ...overrides,
  };
}

describe("summarizeHome", () => {
  it("Web のホームと同じ数え方で、返事待ち・新しい本マッチング・やり取り中を数える", () => {
    const summary = summarizeHome(
      [
        proposal({ proposal_id: "new" }),
        proposal({ proposal_id: "expired", expires_at: "2026-11-24T11:00:00Z" }),
        proposal({ proposal_id: "accepted", status: "accepted" }),
        proposal({ proposal_id: "matched", match_id: "m9", match_status: "active" }),
      ],
      [
        match({ match_id: "fresh" }),
        match({ match_id: "talk", last_message_at: "2026-11-24T10:00:00Z", unread_count: 2 }),
        match({ match_id: "closed", status: "closed" }),
      ],
      NOW,
    );
    expect(summary).toEqual({
      awaitingYou: 1,
      talking: false,
      liked: 1,
      newMatches: 1,
      talks: 1,
      unread: 2,
    });
  });

  it("AIどうしが話している途中のお相手は、期限の見込みを過ぎていても返事待ちに数え、話している途中かを返す（設計判断 197）", () => {
    const talking = proposal({
      proposal_id: "talking",
      talk_status: "talking",
      // 会話の途中の期限は見込み（会話が延びると、見込みを過ぎることがある）
      expires_at: "2026-11-24T11:00:00Z",
      likes_from: "2026-11-25T21:00:00Z",
      talk_day: 1,
      talk_days: 3,
    });
    const ended = proposal({ proposal_id: "ended", talk_status: "ended" });
    expect(summarizeHome([talking, ended], [], NOW)).toMatchObject({
      awaitingYou: 2,
      talking: true,
    });
    expect(summarizeHome([ended], [], NOW)).toMatchObject({ awaitingYou: 1, talking: false });
    // いいねして返事を待っている途中の会話は、あなたの返事待ちに数えない
    expect(summarizeHome([{ ...talking, status: "accepted" }], [], NOW)).toMatchObject({
      awaitingYou: 0,
      talking: false,
      liked: 1,
    });
  });
});

/** Supabase の読み取りの代わり（テーブルと関数ごとに返す値を決める。failing の関数は読めなかったことにする） */
function fakeSupabase(
  tables: Record<string, unknown>,
  rpcs: Record<string, unknown>,
  failing: string[] = [],
) {
  const query = (table: string) => {
    const chain = {
      // 一覧の読み取り（maybeSingle を呼ばないとき）の結果
      data: Array.isArray(tables[table]) ? (tables[table] as unknown[]) : [],
      error: failing.includes(table) ? new Error(`${table} failed`) : null,
      select: () => chain,
      eq: () => chain,
      order: () => chain,
      limit: () => chain,
      maybeSingle: async () => ({ data: tables[table] ?? null, error: null }),
    };
    return chain;
  };
  return {
    from: query,
    rpc: async (name: string) =>
      failing.includes(name)
        ? { data: null, error: new Error(`${name} failed`) }
        : { data: rpcs[name] ?? null, error: null },
  } as unknown as AppSupabase;
}

const readyProfile = {
  user_id: "u1",
  display_name: "ゆうた",
  status: "active",
  consented_at: "2026-11-01T00:00:00Z",
  terms_version: TERMS_VERSION,
  prefecture: "13",
  age_verified_at: "2026-11-02T00:00:00Z",
  questionnaire_completed_at: "2026-11-02T00:00:00Z",
};

describe("loadHome", () => {
  it("登録が済んだ人には、件数と段階を返す", async () => {
    const supabase = fakeSupabase(
      {
        profiles: readyProfile,
        age_verifications: { status: "approved" },
        agent_personas: { id: "persona-1", style: { tone: "casual" } },
        plan_limits: { max_pending_proposals: 5 },
      },
      {
        service_phase: "beta",
        list_my_proposals: [proposal({})],
        list_my_matches: [match({})],
        my_conversation_count: 7,
        my_ai_chat_talker_count: 3,
      },
    );
    const home = await loadHome(supabase, USER, { now: NOW });
    expect(home).toEqual({
      greeting: "こんばんは",
      name: "ゆうた",
      step: { kind: "home" },
      phase: "beta",
      paused: false,
      autoMatching: true,
      summary: { awaitingYou: 1, talking: false, liked: 0, newMatches: 1, talks: 0, unread: 0 },
      suggestReview: false,
      pendingLimit: 5,
      conversations: 7,
      aiChatTalkers: 3,
      // 見出しの横のアバター（本人の利用者 ID とあなたのAIの話し方。設計判断 201）
      avatar: { seed: "u1", style: { tone: "casual" } },
      // 返事を待っているお相手がいる日は、ひとことと今日の1問を出さない（設計判断 241）
      waiting: null,
      noCandidates: null,
    });
  });

  it("お相手を待つ日は、あなたのAIのひとことと今日の1問を返す（設計判断 241）", async () => {
    const tables = {
      profiles: readyProfile,
      age_verifications: { status: "approved" },
      agent_personas: { id: "persona-1", style: { tone: "casual" } },
      questionnaire_answers: [
        { question_id: "tone", answer: "casual", updated_at: "2026-11-02T00:00:00Z" },
      ],
    };
    const rpcs = { service_phase: "beta", list_my_proposals: [], list_my_matches: [] };
    const home = await loadHome(fakeSupabase(tables, rpcs), USER, { now: NOW });
    expect(home?.waiting?.word).toBeTruthy();
    expect(home?.waiting?.question.kind).toBe("ask");

    // 今日の分に答えていれば、次は明日
    const answered = {
      ...tables,
      questionnaire_answers: [
        { question_id: "daily_pet", answer: "cat", updated_at: "2026-11-24T01:00:00Z" },
      ],
    };
    const done = await loadHome(fakeSupabase(answered, rpcs), USER, { now: NOW });
    expect(done?.waiting?.question).toEqual({ kind: "answered" });

    // お休み中と、回答を読めないときは出さない（ホームは出す）
    const paused = { ...tables, profiles: { ...readyProfile, status: "paused" } };
    expect((await loadHome(fakeSupabase(paused, rpcs), USER, { now: NOW }))?.waiting).toBeNull();
    const broken = await loadHome(fakeSupabase(tables, rpcs, ["questionnaire_answers"]), USER, {
      now: NOW,
    });
    expect(broken?.step).toEqual({ kind: "home" });
    expect(broken?.waiting).toBeNull();
  });

  it("あなたのAIの話し方を読めないときは、アバターを出さない（ホームは出す。設計判断 201）", async () => {
    const supabase = fakeSupabase(
      {
        profiles: readyProfile,
        age_verifications: { status: "approved" },
        // 話し方がない（読めなかったときと同じ）
        agent_personas: { id: "persona-1" },
      },
      { service_phase: "beta", list_my_proposals: [], list_my_matches: [] },
    );
    const home = await loadHome(supabase, USER, { now: NOW });
    expect(home?.step).toEqual({ kind: "home" });
    expect(home?.avatar).toBeNull();
  });

  it("毎晩の自動のAIマッチングを止めていれば、そのことを返す（設計判断 197）", async () => {
    const supabase = fakeSupabase(
      {
        profiles: { ...readyProfile, auto_matching: false },
        age_verifications: { status: "approved" },
        agent_personas: { id: "persona-1" },
      },
      { service_phase: "beta", list_my_proposals: [], list_my_matches: [] },
    );
    const home = await loadHome(supabase, USER, { now: NOW });
    expect(home?.autoMatching).toBe(false);
  });

  it("AIが話した人数を読めなくても、ホームは出す（数を出さないだけ。設計判断 126）", async () => {
    const supabase = fakeSupabase(
      {
        profiles: readyProfile,
        age_verifications: { status: "approved" },
        agent_personas: { id: "persona-1" },
      },
      { service_phase: "beta", list_my_proposals: [], list_my_matches: [] },
      ["my_conversation_count"],
    );
    const home = await loadHome(supabase, USER, { now: NOW });
    expect(home?.summary).toEqual({
      awaitingYou: 0,
      talking: false,
      liked: 0,
      newMatches: 0,
      talks: 0,
      unread: 0,
    });
    expect(home?.conversations).toBeNull();
  });

  it("AIと話した人の数を読めなくても、ホームは出す（数を出さないだけ。設計判断 193）", async () => {
    const supabase = fakeSupabase(
      {
        profiles: readyProfile,
        age_verifications: { status: "approved" },
        agent_personas: { id: "persona-1" },
      },
      {
        service_phase: "beta",
        list_my_proposals: [],
        list_my_matches: [],
        my_conversation_count: 2,
      },
      ["my_ai_chat_talker_count"],
    );
    const home = await loadHome(supabase, USER, { now: NOW });
    expect(home?.conversations).toBe(2);
    expect(home?.aiChatTalkers).toBeNull();
  });

  it("条件に合う方と全員組み終えた人には、ゆるめられる条件の設問を返す（設計判断 245）", async () => {
    const tables = {
      profiles: readyProfile,
      age_verifications: { status: "approved" },
      agent_personas: { id: "persona-1" },
      questionnaire_answers: [
        { question_id: "partner_smoking", answer: "non_smoker_only", updated_at: "2026-11-01" },
      ],
    };
    const rpcs = {
      service_phase: "beta",
      list_my_proposals: [],
      list_my_matches: [],
      my_candidates_exhausted: true,
    };
    const load = async (t: Record<string, unknown>, r: Record<string, unknown>) =>
      (await loadHome(fakeSupabase(t, r), USER, { now: NOW }))?.noCandidates;
    expect((await load(tables, rpcs))?.map((a) => a.step)).toEqual(["partner_smoking"]);
    // 候補が残っている・お休み中・事前登録の間は出さない
    expect(await load(tables, { ...rpcs, my_candidates_exhausted: false })).toBeNull();
    expect(
      await load({ ...tables, profiles: { ...readyProfile, status: "paused" } }, rpcs),
    ).toBeNull();
    expect(await load(tables, { ...rpcs, service_phase: "prelaunch" })).toBeNull();
  });

  it("今のあなたのAIへの本人らしさの評価が低ければ、質問票の見直しを勧める（お休み中は勧めない）", async () => {
    const tables = {
      profiles: readyProfile,
      age_verifications: { status: "approved" },
      agent_personas: { id: "persona-1" },
    };
    const rpcs = {
      service_phase: "beta",
      list_my_proposals: [],
      list_my_matches: [],
      my_recent_likeness_ratings: [
        { likeness_rating: 2, responded_at: "2026-11-24T10:00:00Z" },
        { likeness_rating: 3, responded_at: "2026-11-23T10:00:00Z" },
      ],
    };
    expect((await loadHome(fakeSupabase(tables, rpcs), USER, { now: NOW }))?.suggestReview).toBe(
      true,
    );

    const paused = { ...tables, profiles: { ...readyProfile, status: "paused" } };
    expect((await loadHome(fakeSupabase(paused, rpcs), USER, { now: NOW }))?.suggestReview).toBe(
      false,
    );

    const good = {
      ...rpcs,
      my_recent_likeness_ratings: [{ likeness_rating: 4, responded_at: "2026-11-24T10:00:00Z" }],
    };
    expect((await loadHome(fakeSupabase(tables, good), USER, { now: NOW }))?.suggestReview).toBe(
      false,
    );
  });

  it("登録の途中なら件数は読まず、次の手続きを返す", async () => {
    const supabase = fakeSupabase(
      { profiles: { ...readyProfile, consented_at: null } },
      { service_phase: "prelaunch" },
    );
    const home = await loadHome(supabase, USER, { now: NOW });
    expect(home?.summary).toBeNull();
    expect(home?.avatar).toBeNull();
    expect(home?.phase).toBe("prelaunch");
    expect(home?.step).toMatchObject({ kind: "continue", path: "/onboarding/consent" });
  });

  it("同じメールの受信箱で、すでに登録されている人には件数を読まず、その案内を返す（設計判断 185）", async () => {
    const supabase = fakeSupabase(
      {
        profiles: readyProfile,
        age_verifications: { status: "approved" },
        agent_personas: { id: "persona-1" },
      },
      { service_phase: "live", my_duplicate_account: "registered" },
    );
    const home = await loadHome(supabase, USER, { now: NOW });
    expect(home?.summary).toBeNull();
    expect(home?.step).toEqual({ kind: "alreadyRegistered" });
  });

  it("同意済みかは、サーバーから読んだいまの規約の版で判定する（設計判断 175）", async () => {
    const tables = {
      profiles: { ...readyProfile, terms_version: "2026-11-30" },
      age_verifications: { status: "approved" },
      agent_personas: { id: "persona-1" },
    };
    // サーバーで改定されていたら、同意をやり直す
    const renewed = await loadHome(fakeSupabase(tables, { service_phase: "live" }), USER, {
      now: NOW,
      termsVersion: Promise.resolve("2026-12-10"),
    });
    expect(renewed?.step).toMatchObject({ kind: "continue", path: "/onboarding/consent" });
    // アプリに組み込んだ版のほうが新しくても、サーバーの版に同意済みならホーム
    const current = await loadHome(fakeSupabase(tables, { service_phase: "live" }), USER, {
      now: NOW,
      termsVersion: Promise.resolve("2026-11-30"),
    });
    expect(current?.step).toEqual({ kind: "home" });
  });

  it("メールアドレスのない人（LINE・X などのログイン）は、メールアドレスの登録を案内する（設計判断 211）", async () => {
    const supabase = fakeSupabase(
      { profiles: { ...readyProfile, consented_at: null, terms_version: null } },
      { service_phase: "live" },
    );
    const home = await loadHome(supabase, { id: "u1", email: "" }, { now: NOW });
    expect(home?.step).toMatchObject({
      kind: "continue",
      path: "/onboarding/email",
      title: "メールアドレスの登録",
    });
  });

  it("プロフィールがなければ null", async () => {
    const supabase = fakeSupabase({}, { service_phase: "live" });
    expect(await loadHome(supabase, USER, { now: NOW })).toBeNull();
  });
});
