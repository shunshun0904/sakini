import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@sakini/shared";

vi.mock("server-only", () => ({}));
const sent: string[] = [];
vi.mock("@/lib/mailer", () => ({
  sendMailSafely: vi.fn(async (mail: { to: string }) => {
    sent.push(mail.to);
    return true;
  }),
}));

const { ID_CHUNK_SIZE, notifyUsers } = await import("./notifications");

/** profiles を ID で絞って読む呼び出しを数える、Supabase の代わり（DB 関数は Data API と同じく1000行まで返す） */
function fakeAdmin(chunks: string[][], rpcSizes: number[] = []) {
  return {
    from: () => {
      let ids: string[] = [];
      const chain = {
        select: () => chain,
        in: (column: string, values: string[]) => {
          if (column === "user_id") {
            ids = values;
            chunks.push(values);
          }
          return chain;
        },
        eq: () => chain,
        then: (resolve: (value: unknown) => void) =>
          resolve({
            data: ids.map((id) => ({ user_id: id, display_name: "x", prefecture: "13" })),
            error: null,
          }),
      };
      return chain;
    },
    rpc: async (_name: string, args: { p_user_ids: string[] }) => {
      rpcSizes.push(args.p_user_ids.length);
      return {
        data: args.p_user_ids
          .slice(0, 1000)
          .map((id) => ({ user_id: id, email: `${id}@example.com` })),
        error: null,
      };
    },
  } as unknown as SupabaseClient<Database>;
}

describe("notifyUsers", () => {
  beforeEach(() => {
    sent.length = 0;
  });

  it("多くの人に送るときは、ID を分けて読む（URL が長すぎて読めなくならないように）", async () => {
    const ids = Array.from({ length: 250 }, (_, i) => `u${i}`);
    const chunks: string[][] = [];
    const count = await notifyUsers(fakeAdmin(chunks), ids, () => ({ subject: "s", text: "t" }));
    expect(chunks.map((c) => c.length)).toEqual([ID_CHUNK_SIZE, ID_CHUNK_SIZE, 50]);
    expect(count).toBe(250);
    expect(new Set(sent).size).toBe(250);
  });

  it("1000人を超えても全員に送る（メールアドレスも、ID と同じ人数ずつ読む）", async () => {
    const ids = Array.from({ length: 2500 }, (_, i) => `u${i}`);
    const rpcSizes: number[] = [];
    const count = await notifyUsers(fakeAdmin([], rpcSizes), ids, () => ({
      subject: "s",
      text: "t",
    }));
    expect(count).toBe(2500);
    expect(new Set(sent).size).toBe(2500);
    expect(Math.max(...rpcSizes)).toBe(ID_CHUNK_SIZE);
  });
});
