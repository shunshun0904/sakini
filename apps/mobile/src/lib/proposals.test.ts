import { PROPOSAL_LIST_TEXT, TALK_TEXT } from "@sakini/shared";
import { loadProposalDetail, loadProposalList, type ProposalList } from "./proposals";
import type { AppSupabase } from "./supabase";

type Row = Record<string, unknown>;

/**
 * Supabase の読み取りの代わり。表ごとの行を、eq・in の条件で絞って返す（並べ替えは行の順のまま）。
 * 写真の署名付きURLは https://signed/<パス> にする。
 */
function fakeSupabase(tables: Record<string, Row[]>, rpcs: Record<string, unknown>) {
  const from = (table: string) => {
    const filters: ((row: Row) => boolean)[] = [];
    const rows = () => (tables[table] ?? []).filter((row) => filters.every((f) => f(row)));
    const chain = {
      select: () => chain,
      eq: (column: string, value: unknown) => {
        filters.push((row) => row[column] === value);
        return chain;
      },
      in: (column: string, values: unknown[]) => {
        filters.push((row) => values.includes(row[column]));
        return chain;
      },
      order: () => chain,
      limit: () => chain,
      maybeSingle: async () => ({ data: rows()[0] ?? null, error: null }),
      then: (resolve: (value: { data: Row[]; error: null }) => unknown) =>
        Promise.resolve({ data: rows(), error: null }).then(resolve),
    };
    return chain;
  };
  return {
    from,
    rpc: async (name: string) => ({ data: rpcs[name] ?? null, error: null }),
    storage: {
      from: () => ({
        createSignedUrls: async (paths: string[]) => ({
          data: paths.map((path) => ({ path, signedUrl: `https://signed/${path}` })),
          error: null,
        }),
      }),
    },
  } as unknown as AppSupabase;
}

const NOW = new Date("2026-11-24T12:00:00Z");
const PROPOSAL_ID = "11111111-1111-4111-8111-111111111111";

function listRow(overrides: Row): Row {
  return {
    proposal_id: PROPOSAL_ID,
    counterpart_id: "u2",
    counterpart_name: "あやね",
    counterpart_age: 30,
    counterpart_prefecture: "13",
    counterpart_interests: ["travel", "unknown"],
    my_reasons: ["休日の過ごし方が近い", "話が弾んだ"],
    compatibility: 0.825,
    status: "pending",
    expires_at: "2026-11-27T00:00:00Z",
    match_id: null,
    match_status: null,
    created_at: "2026-11-24T00:00:00Z",
    likes_from: null,
    talk_ends_at: null,
    talk_day: null,
    talk_days: null,
    talk_next_at: null,
    talk_status: "legacy",
    ...overrides,
  };
}

describe("loadProposalList", () => {
  it("前の流れの返事待ちを「返事を待っている」に、ほかをこれまでのお相手に分け、承認済みの写真を付ける", async () => {
    const supabase = fakeSupabase(
      {
        profiles: [{ user_id: "u1", auto_matching: true }],
        photos: [
          { user_id: "u2", storage_path: "u2/a.jpg", review_status: "approved" },
          { user_id: "u3", storage_path: "u3/pending.jpg", review_status: "pending" },
        ],
      },
      {
        service_phase: "beta",
        list_my_proposals: [
          listRow({}),
          listRow({
            proposal_id: "p-matched",
            counterpart_id: "u3",
            counterpart_name: "けんた",
            status: "accepted",
            match_id: "m1",
            match_status: "active",
          }),
          listRow({ proposal_id: "p-expired", expires_at: "2026-11-24T11:00:00Z" }),
        ],
      },
    );
    const list = await loadProposalList(supabase, "u1", NOW);
    expect(list.phase).toBe("beta");
    expect(list.autoMatching).toBe(true);
    expect(list.waiting).toEqual<ProposalList["waiting"]>([
      {
        id: PROPOSAL_ID,
        name: "あやね",
        age: 30,
        area: "東京都",
        interests: ["旅行"],
        highlight: "休日の過ごし方が近い",
        compatibility: 83,
        expiresAt: "2026-11-27T00:00:00Z",
        view: "awaiting_you",
        talk: "legacy",
        talking: null,
        section: "waiting",
        note: "回答期限：11月27日（金）9:00",
        matchId: null,
        photoUrl: "https://signed/u2/a.jpg",
      },
    ]);
    expect(list.talking).toEqual([]);
    expect(list.past.map((p) => [p.id, p.view, p.matchId, p.photoUrl])).toEqual([
      // 審査中の写真は出さない
      ["p-matched", "matched", "m1", null],
      ["p-expired", "expired", null, "https://signed/u2/a.jpg"],
    ]);
  });

  it("数晩の会話は、話している途中と、会話が終わって返事を待っているに分ける（設計判断 197）", async () => {
    const talking = {
      talk_status: "talking",
      my_reasons: [],
      compatibility: null,
      talk_day: 1,
      talk_days: 3,
      likes_from: "2026-11-25T21:00:00Z",
      // 会話の途中の期限は見込みなので、過ぎていても期限切れにしない
      expires_at: "2026-11-24T11:00:00Z",
    };
    const supabase = fakeSupabase(
      { profiles: [{ user_id: "u1", auto_matching: false }], photos: [] },
      {
        service_phase: "live",
        list_my_proposals: [
          listRow({ ...talking, proposal_id: "p-talking" }),
          listRow({
            ...talking,
            proposal_id: "p-liked",
            status: "accepted",
            talk_day: 2,
            // 日本時間の22:10
            talk_next_at: "2026-11-24T13:10:00Z",
            likes_from: "2026-11-23T21:00:00Z",
          }),
          listRow({
            proposal_id: "p-ended",
            talk_status: "ended",
            talk_ends_at: "2026-11-24T10:00:00Z",
            expires_at: "2026-11-27T00:00:00Z",
          }),
        ],
      },
    );
    const list = await loadProposalList(supabase, "u1", NOW);
    expect(list.autoMatching).toBe(false);
    expect(list.talking.map((p) => [p.id, p.view, p.talking, p.note, p.highlight])).toEqual([
      [
        "p-talking",
        "awaiting_you",
        // 次の発言の時刻がないのは、その日の分が終わったとき
        { day: 1, days: 3, next: "続きは、明日また届きます。" },
        TALK_TEXT.likesFromShort("2026-11-25T21:00:00Z"),
        null,
      ],
      [
        "p-liked",
        "awaiting_partner",
        { day: 2, days: 3, next: "次は22時ごろに届きます。" },
        PROPOSAL_LIST_TEXT.liked,
        null,
      ],
    ]);
    expect(list.talking.map((p) => p.compatibility)).toEqual([null, null]);
    expect(list.waiting.map((p) => [p.id, p.talk, p.talking, p.note])).toEqual([
      ["p-ended", "ended", null, "回答期限：11月27日（金）9:00"],
    ]);
    expect(list.liked).toEqual([]);
    expect(list.past).toEqual([]);
  });

  it("2人とも位置情報を使っていれば、住まいに距離の目安を添える（設計判断 118）", async () => {
    const supabase = fakeSupabase(
      { photos: [] },
      {
        service_phase: "beta",
        list_my_proposals: [
          listRow({ distance_band: "within_10km" }),
          listRow({ proposal_id: "p-far", counterpart_id: "u4", distance_band: "over_50km" }),
          listRow({ proposal_id: "p-none", counterpart_id: "u5", distance_band: null }),
        ],
      },
    );
    const list = await loadProposalList(supabase, "u1", NOW);
    expect(list.waiting.map((item) => item.area)).toEqual([
      "東京都・10km以内",
      "東京都・50kmより遠い",
      "東京都",
    ]);
  });

  it("会話が終わっていいねしたお相手は「お相手の返事を待っています」に分ける（設計判断 244）", async () => {
    const supabase = fakeSupabase(
      { photos: [] },
      { list_my_proposals: [listRow({ status: "accepted", talk_status: "ended" })] },
    );
    const list = await loadProposalList(supabase, "u1", NOW);
    expect(list.liked).toHaveLength(1);
    expect(list.liked[0]?.note).toContain("お相手の返事を待っています");
    expect(list.past).toEqual([]);
  });

  it("段階と自動のAIマッチングが読めなければ正式公開・オンとして扱い、お相手がいなければ空", async () => {
    const supabase = fakeSupabase({}, { list_my_proposals: [] });
    const list = await loadProposalList(supabase, "u1", NOW);
    expect(list).toEqual({
      phase: "live",
      autoMatching: true,
      waiting: [],
      talking: [],
      liked: [],
      past: [],
    });
  });
});

describe("loadProposalDetail", () => {
  const tables: Record<string, Row[]> = {
    proposals: [
      {
        id: PROPOSAL_ID,
        session_id: "s1",
        counterpart_id: "u2",
        status: "pending",
        expires_at: "2026-11-27T00:00:00Z",
        compatibility: 0.75,
      },
    ],
    profiles: [{ user_id: "u1", display_name: "ゆうた" }],
    agent_messages: [
      { session_id: "s1", turn: 1, speaker: "a", content: "こんにちは" },
      { session_id: "s1", turn: 2, speaker: "b", content: "はじめまして" },
    ],
    agent_judgments: [
      { session_id: "s1", side: "b", reasons: ["わたしの側の理由"] },
      { session_id: "s1", side: "a", reasons: ["お相手の側の理由"] },
    ],
    matches: [],
    agent_personas: [{ user_id: "u1", is_active: true, style: { interests: ["travel"] } }],
    photos: [
      { user_id: "u2", storage_path: "u2/1.jpg", review_status: "approved" },
      { user_id: "u2", storage_path: "u2/2.jpg", review_status: "approved" },
      { user_id: "u2", storage_path: "u2/x.jpg", review_status: "pending" },
      // 自分の写真は審査中でも出す（本マッチングのお祝いの画面で使う）
      { user_id: "u1", storage_path: "u1/me.jpg", review_status: "pending" },
    ],
  };
  const counterpart = {
    counterpart_id: "u2",
    display_name: "あやね",
    age: 30,
    prefecture: "13",
    interests: ["travel", "gourmet", "unknown"],
    priorities: ["family", "unknown"],
    marriage_intent: "undecided",
    persona_text: "都内で働いています。",
    my_side: "b",
  };

  it("お相手のプロフィール・会話・自分の側の理由・共通の趣味をまとめる", async () => {
    const supabase = fakeSupabase(
      {
        ...tables,
        voice_requests: [
          { session_id: "s1", turn: 2 },
          { session_id: "s2", turn: 4 },
        ],
      },
      { get_proposal_counterpart: [counterpart] },
    );
    const detail = await loadProposalDetail(supabase, "u1", PROPOSAL_ID, NOW);
    expect(detail).toEqual({
      id: PROPOSAL_ID,
      sessionId: "s1",
      counterpartId: "u2",
      name: "あやね",
      age: 30,
      area: "東京都",
      interests: [
        { value: "travel", label: "旅行", common: true },
        { value: "gourmet", label: "グルメ・カフェ", common: false },
      ],
      // 知らない値は出さない
      priorities: ["家族"],
      marriageIntent: "まだわからない",
      personaText: "都内で働いています。",
      reasons: ["わたしの側の理由"],
      compatibility: 75,
      messages: [
        { session_id: "s1", turn: 1, speaker: "a", content: "こんにちは" },
        { session_id: "s1", turn: 2, speaker: "b", content: "はじめまして" },
      ],
      // 「私らしくない」で、もう希望を残した発言（設計判断 251）
      voicedTurns: [2],
      mySide: "b",
      labels: { a: "あやねさんのAI", b: "あなたのAI" },
      view: "awaiting_you",
      talk: "legacy",
      likesFrom: null,
      talkDay: null,
      talkDays: null,
      talkNextAt: null,
      expiresAt: "2026-11-27T00:00:00Z",
      matchId: null,
      photoUrls: ["https://signed/u2/1.jpg", "https://signed/u2/2.jpg"],
      myName: "ゆうた",
      myPhotoUrl: "https://signed/u1/me.jpg",
      // あなたのAIのアバター（本人の利用者 ID と話し方。設計判断 201）
      myAvatar: { seed: "u1", style: { interests: ["travel"] } },
    });
  });

  it("数晩の会話の途中は、AIの感想（理由と相性の目安）を出さず、見えている所まで何日目かを出す（設計判断 197）", async () => {
    const talkingTables: Record<string, Row[]> = {
      ...tables,
      proposals: [
        {
          ...tables.proposals![0],
          // 会話の途中の期限は見込みなので、過ぎていても期限切れにしない
          expires_at: "2026-11-24T11:00:00Z",
          opens_at: "2026-11-23T10:00:00Z",
          likes_from: "2026-11-24T21:00:00Z",
          talk_ends_at: null,
        },
      ],
      agent_messages: [
        { session_id: "s1", turn: 1, speaker: "a", content: "こんにちは", day: 1 },
        { session_id: "s1", turn: 7, speaker: "b", content: "昨日の続きです", day: 2 },
      ],
    };
    const supabase = fakeSupabase(talkingTables, {
      get_proposal_counterpart: [
        { ...counterpart, talk_days: 3, talk_next_at: "2026-11-24T11:10:00Z" },
      ],
    });
    expect(await loadProposalDetail(supabase, "u1", PROPOSAL_ID, NOW)).toMatchObject({
      view: "awaiting_you",
      talk: "talking",
      likesFrom: "2026-11-24T21:00:00Z",
      talkDay: 2,
      talkDays: 3,
      talkNextAt: "2026-11-24T11:10:00Z",
      reasons: [],
      compatibility: null,
    });

    // 会話が終わったら、AIの感想を出す
    const ended = fakeSupabase(
      {
        ...talkingTables,
        proposals: [
          {
            ...talkingTables.proposals![0],
            expires_at: "2026-11-27T00:00:00Z",
            talk_ends_at: "2026-11-24T11:00:00Z",
          },
        ],
      },
      { get_proposal_counterpart: [{ ...counterpart, talk_days: 3 }] },
    );
    expect(await loadProposalDetail(ended, "u1", PROPOSAL_ID, NOW)).toMatchObject({
      view: "awaiting_you",
      talk: "ended",
      reasons: ["わたしの側の理由"],
      compatibility: 75,
    });
  });

  it("本マッチングが成立していれば matched、終了していれば ended", async () => {
    const matched = fakeSupabase(
      { ...tables, matches: [{ session_id: "s1", id: "m1", status: "active" }] },
      { get_proposal_counterpart: [counterpart] },
    );
    expect(await loadProposalDetail(matched, "u1", PROPOSAL_ID, NOW)).toMatchObject({
      view: "matched",
      matchId: "m1",
    });
    const ended = fakeSupabase(
      { ...tables, matches: [{ session_id: "s1", id: "m1", status: "closed" }] },
      { get_proposal_counterpart: [counterpart] },
    );
    expect(await loadProposalDetail(ended, "u1", PROPOSAL_ID, NOW)).toMatchObject({
      view: "ended",
    });
  });

  it("見つからない・見る権限がない・id の形が違うときは null", async () => {
    const supabase = fakeSupabase(tables, { get_proposal_counterpart: [] });
    expect(await loadProposalDetail(supabase, "u1", PROPOSAL_ID, NOW)).toBeNull();
    expect(
      await loadProposalDetail(
        fakeSupabase(tables, { get_proposal_counterpart: [counterpart] }),
        "u1",
        "not-a-uuid",
        NOW,
      ),
    ).toBeNull();
  });
});
