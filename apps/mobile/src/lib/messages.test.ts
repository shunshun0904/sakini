import { loadChat, loadMatchList, markMatchRead } from "./messages";
import type { AppSupabase } from "./supabase";

type Row = Record<string, unknown>;

/** Supabase の読み取りの代わり（表ごとの行を eq で絞る。関数は名前ごとに返す値を決める） */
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

const MATCH_ID = "22222222-2222-4222-8222-222222222222";

function matchRow(overrides: Row): Row {
  return {
    match_id: MATCH_ID,
    counterpart_id: "u2",
    counterpart_name: "あやね",
    status: "active",
    created_at: "2026-11-24T00:00:00Z",
    last_message: null,
    last_message_at: null,
    unread_count: 0,
    ...overrides,
  };
}

describe("loadMatchList", () => {
  it("メッセージのない本マッチングは新しい本マッチングに、ほかはやりとりに分ける", async () => {
    const supabase = fakeSupabase(
      { photos: [{ user_id: "u2", storage_path: "u2/a.jpg", review_status: "approved" }] },
      {
        list_my_matches: [
          matchRow({}),
          matchRow({
            match_id: "m-talk",
            counterpart_id: "u3",
            counterpart_name: "けんた",
            last_message: "こんにちは",
            last_message_at: "2026-11-24T01:00:00Z",
            unread_count: 2,
          }),
          matchRow({ match_id: "m-closed", status: "closed" }),
        ],
      },
    );
    const list = await loadMatchList(supabase);
    expect(list.fresh.map((m) => [m.id, m.photoUrl])).toEqual([
      [MATCH_ID, "https://signed/u2/a.jpg"],
    ]);
    expect(list.talks.map((m) => [m.id, m.closed, m.lastMessage, m.unread])).toEqual([
      ["m-talk", false, "こんにちは", 2],
      ["m-closed", true, null, 0],
    ]);
  });
});

describe("loadChat", () => {
  const tables: Record<string, Row[]> = {
    messages: [
      // 新しい順で読み、古い順に並べ直す
      {
        match_id: MATCH_ID,
        id: "b",
        sender_id: "u2",
        body: "2通目",
        created_at: "2026-11-24T01:01:00Z",
        hidden_at: null,
      },
      {
        match_id: MATCH_ID,
        id: "a",
        sender_id: "u1",
        body: "1通目",
        created_at: "2026-11-24T01:00:00Z",
        hidden_at: null,
      },
    ],
    proposals: [{ id: "p1", session_id: "s1", user_id: "u1" }],
    agent_judgments: [{ session_id: "s1", reasons: ["休日の過ごし方が近い"] }],
    photos: [],
    profiles: [{ user_id: "u1", display_name: "ゆうた" }],
  };
  const detail = {
    match_id: MATCH_ID,
    session_id: "s1",
    counterpart_id: "u2",
    counterpart_name: "あやね",
    status: "active",
    created_at: "2026-11-24T00:00:00Z",
  };

  it("やり取り・プロフィールへの提案・話題のヒントを読む。権利があれば鍵をかけない", async () => {
    const supabase = fakeSupabase(tables, {
      get_match_detail: [detail],
      messaging_access: [{ allowed: true }],
      list_my_matches: [matchRow({ unread_count: 1 })],
    });
    const chat = await loadChat(supabase, "u1", MATCH_ID);
    expect(chat).toMatchObject({
      matchId: MATCH_ID,
      counterpartId: "u2",
      name: "あやね",
      proposalId: "p1",
      topics: ["休日の過ごし方が近い"],
      closed: false,
      locked: false,
      myName: "ゆうた",
      // 本マッチングのあとの一言に、まだ答えていない
      askFeedback: true,
    });
    expect(chat?.messages.map((m) => m.id)).toEqual(["a", "b"]);
  });

  it("本マッチングのあとの一言に答えていれば、もう聞かない（設計判断 94）", async () => {
    const supabase = fakeSupabase(
      { ...tables, feedback: [{ id: "f1", source: "after_match", match_id: MATCH_ID }] },
      {
        get_match_detail: [detail],
        messaging_access: [{ allowed: true }],
        list_my_matches: [matchRow({})],
      },
    );
    expect((await loadChat(supabase, "u1", MATCH_ID))?.askFeedback).toBe(false);
  });

  it("読む・送る権利がなければ鍵をかけ、届いている件数を持つ", async () => {
    const supabase = fakeSupabase(tables, {
      get_match_detail: [{ ...detail, status: "closed" }],
      messaging_access: [{ allowed: false, reason: "membership_required" }],
      list_my_matches: [matchRow({ unread_count: 3 })],
    });
    expect(await loadChat(supabase, "u1", MATCH_ID)).toMatchObject({
      locked: true,
      lockedUnread: 3,
      closed: true,
    });
  });

  it("当事者でない・見つからない・id の形が違うときは null", async () => {
    expect(
      await loadChat(fakeSupabase(tables, { get_match_detail: [] }), "u1", MATCH_ID),
    ).toBeNull();
    expect(
      await loadChat(fakeSupabase(tables, { get_match_detail: [detail] }), "u1", "nope"),
    ).toBeNull();
  });
});

describe("markMatchRead", () => {
  it("既読にする呼び出しを、組み立てるだけでなく実際に送る", async () => {
    // Supabase の呼び出しと同じく、then を呼ぶまで送らない偽物
    const sent: unknown[] = [];
    const supabase = {
      rpc: (name: string, args: unknown) => ({
        then: (resolve: (value: { data: null; error: null }) => unknown) => {
          sent.push([name, args]);
          return Promise.resolve({ data: null, error: null }).then(resolve);
        },
      }),
    } as unknown as AppSupabase;
    await markMatchRead(supabase, MATCH_ID);
    expect(sent).toEqual([["mark_match_read", { p_match_id: MATCH_ID }]]);
  });
});
