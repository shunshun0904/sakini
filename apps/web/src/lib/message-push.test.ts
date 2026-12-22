import { beforeEach, describe, expect, it, vi } from "vitest";
import type { PushMessage, PushResult } from "./expo-push";
import type { PushSettings } from "./push-settings";
import type { SupabaseAdminClient } from "./supabase/admin";

vi.mock("server-only", () => ({}));
const { captureMessage } = vi.hoisted(() => ({ captureMessage: vi.fn() }));
vi.mock("@sentry/nextjs", () => ({ captureMessage }));

const { messagePushContent, pushNewMessage } = await import("./message-push");

const SENDER = "9b000002-0000-0000-0000-000000000002";
const RECIPIENT = "9b000001-0000-0000-0000-000000000001";
const MATCH = "9b3a0001-0000-0000-0000-000000000001";
const MESSAGE = "9be00001-0000-0000-0000-000000000001";
const PUSHED_AT = "2026-12-03T05:00:00.123456+00:00";
const TOKEN_A = "ExponentPushToken[aaaa]";
const TOKEN_B = "ExponentPushToken[bbbb]";

const SETTINGS: PushSettings = { expo: { accessToken: "expo-token" }, web: null };

type Claim = {
  match_id: string;
  recipient_id: string;
  counterpart_name: string | null;
  unread_count: number;
  pushed_at: string;
  push_tokens: string[];
};

const CLAIM: Claim = {
  match_id: MATCH,
  recipient_id: RECIPIENT,
  counterpart_name: "かなた",
  unread_count: 2,
  pushed_at: PUSHED_AT,
  push_tokens: [TOKEN_A, TOKEN_B],
};

type RpcCall = { name: string; args: Record<string, unknown> };

/** DB 関数の呼び出しを記録する、Supabase の代わり */
function fakeAdmin(claim: Claim | null, failing: string[] = []) {
  const calls: RpcCall[] = [];
  const admin = {
    rpc: async (name: string, args: Record<string, unknown>) => {
      calls.push({ name, args });
      const error = failing.includes(name) ? { message: `${name} failed` } : null;
      if (name === "claim_message_push") return { data: claim ? [claim] : [], error };
      return { data: null, error };
    },
  } as unknown as SupabaseAdminClient;
  return { admin, calls };
}

function fakeSend(result: PushResult) {
  const sent: { messages: readonly PushMessage[]; settings: PushSettings }[] = [];
  const send = async (messages: readonly PushMessage[], settings: PushSettings) => {
    sent.push({ messages, settings });
    return result;
  };
  return { send, sent };
}

describe("messagePushContent", () => {
  it("お相手の名前と未読の数だけを書き、メッセージの中身は書かない（ワーカーの文言と同じ）", () => {
    expect(messagePushContent("かなた", 2, MATCH)).toEqual({
      title: "かなたさんからメッセージ",
      body: "新しいメッセージが届いています（未読 2件）。",
      url: `/messages/${MATCH}`,
    });
    expect(messagePushContent(null, 1, MATCH).title).toBe("お相手からメッセージ");
  });
});

describe("pushNewMessage（設計判断 178）", () => {
  beforeEach(() => {
    captureMessage.mockClear();
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    return () => error.mockRestore();
  });

  it("知らせてよいときは、お相手のすべての端末へ送る", async () => {
    const { admin, calls } = fakeAdmin(CLAIM);
    const { send, sent } = fakeSend({ sent: 2, failed: 0, unregistered: [] });

    await expect(
      pushNewMessage(admin, SENDER, MESSAGE, { settings: SETTINGS, send }),
    ).resolves.toBe("pushed");

    expect(calls).toEqual([
      { name: "claim_message_push", args: { p_sender_id: SENDER, p_message_id: MESSAGE } },
    ]);
    expect(sent).toHaveLength(1);
    expect(sent[0]?.messages.map((m) => m.to)).toEqual([TOKEN_A, TOKEN_B]);
    expect(sent[0]?.messages[0]).toEqual({
      to: TOKEN_A,
      title: "かなたさんからメッセージ",
      body: "新しいメッセージが届いています（未読 2件）。",
      url: `/messages/${MATCH}`,
    });
    expect(sent[0]?.settings).toEqual(SETTINGS);
    expect(captureMessage).not.toHaveBeenCalled();
  });

  it("知らせなくてよいとき（DB 関数が何も返さない）は送らない", async () => {
    const { admin, calls } = fakeAdmin(null);
    const { send, sent } = fakeSend({ sent: 0, failed: 0, unregistered: [] });

    await expect(
      pushNewMessage(admin, SENDER, MESSAGE, { settings: SETTINGS, send }),
    ).resolves.toBe("skipped");
    expect(calls.map((c) => c.name)).toEqual(["claim_message_push"]);
    expect(sent).toHaveLength(0);
  });

  it("届かなくなった宛先は消す。ほかの端末に届けば、記録はそのまま", async () => {
    const { admin, calls } = fakeAdmin(CLAIM);
    const { send } = fakeSend({ sent: 1, failed: 1, unregistered: [TOKEN_B] });

    await expect(
      pushNewMessage(admin, SENDER, MESSAGE, { settings: SETTINGS, send }),
    ).resolves.toBe("pushed");
    expect(calls.slice(1)).toEqual([{ name: "delete_push_tokens", args: { p_tokens: [TOKEN_B] } }]);
    expect(captureMessage).not.toHaveBeenCalled();
  });

  it("どの端末にも届けられなかったら、記録を戻して10分ごとのジョブに任せ、Sentry に知らせる", async () => {
    const { admin, calls } = fakeAdmin(CLAIM);
    const { send } = fakeSend({ sent: 0, failed: 2, unregistered: [] });

    await expect(
      pushNewMessage(admin, SENDER, MESSAGE, { settings: SETTINGS, send }),
    ).resolves.toBe("failed");
    expect(calls.slice(1)).toEqual([
      {
        name: "release_message_push",
        args: { p_match_id: MATCH, p_recipient_id: RECIPIENT, p_pushed_at: PUSHED_AT },
      },
    ]);
    expect(captureMessage).toHaveBeenCalledTimes(1);
    expect(captureMessage).toHaveBeenCalledWith("instant message push failed", {
      level: "warning",
      tags: { area: "push" },
    });
  });

  it("アプリを消していただけ（届かなくなった宛先だけ）なら、宛先を消して記録を戻すが、Sentry には知らせない", async () => {
    const { admin, calls } = fakeAdmin({ ...CLAIM, push_tokens: [TOKEN_A] });
    const { send } = fakeSend({ sent: 0, failed: 1, unregistered: [TOKEN_A] });

    await expect(
      pushNewMessage(admin, SENDER, MESSAGE, { settings: SETTINGS, send }),
    ).resolves.toBe("failed");
    expect(calls.slice(1).map((c) => c.name)).toEqual([
      "delete_push_tokens",
      "release_message_push",
    ]);
    expect(captureMessage).not.toHaveBeenCalled();
  });

  it("宛先を消す・記録を戻すのに失敗しても、例外にしない（ログに残す）", async () => {
    const { admin } = fakeAdmin(CLAIM, ["delete_push_tokens", "release_message_push"]);
    const { send } = fakeSend({ sent: 0, failed: 2, unregistered: [TOKEN_B] });

    await expect(
      pushNewMessage(admin, SENDER, MESSAGE, { settings: SETTINGS, send }),
    ).resolves.toBe("failed");
    expect(console.error).toHaveBeenCalledTimes(2);
  });

  it("知らせてよいかを確かめる DB 関数が失敗したら、例外にする（API のエラーの扱いに任せる）", async () => {
    const { admin } = fakeAdmin(CLAIM, ["claim_message_push"]);
    const { send, sent } = fakeSend({ sent: 0, failed: 0, unregistered: [] });

    await expect(
      pushNewMessage(admin, SENDER, MESSAGE, { settings: SETTINGS, send }),
    ).rejects.toMatchObject({
      message: "claim_message_push failed",
    });
    expect(sent).toHaveLength(0);
  });
});
