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
    ...overrides,
  };
}

describe("loadProposalList", () => {
  it("返事待ちを新着に、ほかをこれまでのお相手に分け、承認済みの写真を付ける", async () => {
    const supabase = fakeSupabase(
      {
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
    const list = await loadProposalList(supabase, NOW);
    expect(list.phase).toBe("beta");
    expect(list.fresh).toEqual<ProposalList["fresh"]>([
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
        matchId: null,
        photoUrl: "https://signed/u2/a.jpg",
      },
    ]);
    expect(list.past.map((p) => [p.id, p.view, p.matchId, p.photoUrl])).toEqual([
      // 審査中の写真は出さない
      ["p-matched", "matched", "m1", null],
      ["p-expired", "expired", null, "https://signed/u2/a.jpg"],
    ]);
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
    const list = await loadProposalList(supabase, NOW);
    expect(list.fresh.map((item) => item.area)).toEqual([
      "東京都・10km以内",
      "東京都・50kmより遠い",
      "東京都",
    ]);
  });

  it("段階が読めなければ正式公開として扱い、お相手がいなければ空", async () => {
    const supabase = fakeSupabase({}, { list_my_proposals: [] });
    const list = await loadProposalList(supabase, NOW);
    expect(list).toEqual({ phase: "live", fresh: [], past: [] });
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
    persona_text: "都内で働いています。",
    my_side: "b",
  };

  it("お相手のプロフィール・会話・自分の側の理由・共通の趣味をまとめる", async () => {
    const supabase = fakeSupabase(tables, { get_proposal_counterpart: [counterpart] });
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
      personaText: "都内で働いています。",
      reasons: ["わたしの側の理由"],
      compatibility: 75,
      messages: [
        { session_id: "s1", turn: 1, speaker: "a", content: "こんにちは" },
        { session_id: "s1", turn: 2, speaker: "b", content: "はじめまして" },
      ],
      mySide: "b",
      labels: { a: "あやねさんのAI", b: "あなたのAI" },
      view: "awaiting_you",
      expiresAt: "2026-11-27T00:00:00Z",
      matchId: null,
      photoUrls: ["https://signed/u2/1.jpg", "https://signed/u2/2.jpg"],
      myName: "ゆうた",
      myPhotoUrl: "https://signed/u1/me.jpg",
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
