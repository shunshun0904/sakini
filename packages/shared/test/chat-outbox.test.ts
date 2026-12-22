import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  CHAT_SEND_TIMEOUT_MS,
  chatRows,
  createChatOutbox,
  type ChatOutboxOptions,
  type OutgoingMessage,
} from "../src/chat-outbox";
import { chatCatchUpSince, type ChatMessage } from "../src/messages";

const row = (id: string, body = id, sender = "me"): ChatMessage => ({
  id,
  sender_id: sender,
  body,
  created_at: `2026-12-22T10:00:0${id.slice(-1)}Z`,
  hidden_at: null,
  caution: null,
});

function setup({ insert, find }: Partial<Pick<ChatOutboxOptions, "insert" | "find">> = {}) {
  let n = 0;
  const state = { pending: [] as OutgoingMessage[], sent: [] as string[] };
  const options = {
    newId: () => `m${++n}`,
    insert: vi.fn<ChatOutboxOptions["insert"]>(
      insert ?? (async ({ id, body }) => ({ data: row(id, body), error: null })),
    ),
    find: vi.fn<ChatOutboxOptions["find"]>(find ?? (async () => ({ data: null }))),
    onChange: (pending: OutgoingMessage[]) => void (state.pending = pending),
    onSent: (message: ChatMessage) => void state.sent.push(message.id),
    onFailed: vi.fn(() => "送れませんでした"),
  };
  return { outbox: createChatOutbox(options), options, state };
}

describe("送るメッセージの列（設計判断 253）", () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());
  const settle = () => vi.advanceTimersByTimeAsync(0);

  it("押したらすぐ列に入り、送れたら列から消える", async () => {
    const { outbox, state } = setup();
    outbox.send("こんにちは");
    expect(state.pending).toMatchObject([{ id: "m1", body: "こんにちは", error: null }]);
    await settle();
    expect(state.pending).toEqual([]);
    expect(state.sent).toEqual(["m1"]);
  });

  it("続けて送っても、前の1通が終わってから次を送る", async () => {
    const waiting: (() => void)[] = [];
    const { outbox, options, state } = setup({
      insert: ({ id }) =>
        new Promise((resolve) => waiting.push(() => resolve({ data: row(id), error: null }))),
    });
    outbox.send("1");
    outbox.send("2");
    await settle();
    expect(options.insert).toHaveBeenCalledTimes(1);
    waiting[0]!();
    await settle();
    expect(options.insert).toHaveBeenCalledTimes(2);
    waiting[1]!();
    await settle();
    expect(state.sent).toEqual(["m1", "m2"]);
  });

  it("送れなければ理由を残し、同じ id で送り直せる。取り消すと消える。次の1通は止めない", async () => {
    const { outbox, options, state } = setup();
    options.insert.mockResolvedValueOnce({ data: null, error: { code: "08006" } });
    outbox.send("1");
    outbox.send("2");
    await settle();
    expect(state.sent).toEqual(["m2"]);
    expect(state.pending).toMatchObject([{ id: "m1", error: "送れませんでした" }]);

    options.insert.mockRejectedValueOnce(new Error("offline"));
    outbox.retry("m1");
    expect(state.pending[0]?.error).toBeNull();
    // 送っている途中は、送り直しも取り消しもできない
    outbox.retry("m1");
    outbox.discard("m1");
    await settle();
    expect(options.insert).toHaveBeenCalledTimes(3);
    expect(options.insert.mock.calls.map(([m]) => m.id)).toEqual(["m1", "m2", "m1"]);
    expect(state.pending).toMatchObject([{ id: "m1", error: "送れませんでした" }]);
    outbox.discard("m1");
    expect(state.pending).toEqual([]);
  });

  it("送り直して「もうある」と断られたら、送れていたものとして扱う（二重に届けない）", async () => {
    const { outbox, options, state } = setup({
      insert: async () => ({ data: null, error: { code: "23505" } }),
      find: async (id) => ({ data: row(id) }),
    });
    outbox.send("1");
    await settle();
    expect(state).toEqual({ pending: [], sent: ["m1"] });
    expect(options.onFailed).not.toHaveBeenCalled();
  });

  it("返事がなければ、待ちすぎずに打ち切る", async () => {
    const { outbox, state } = setup({
      insert: (_, signal) =>
        new Promise((resolve) =>
          signal.addEventListener("abort", () => resolve({ data: null, error: {} })),
        ),
    });
    outbox.send("1");
    await vi.advanceTimersByTimeAsync(CHAT_SEND_TIMEOUT_MS - 1);
    expect(state.pending[0]?.error).toBeNull();
    await vi.advanceTimersByTimeAsync(1);
    expect(state.pending[0]?.error).toBe("送れませんでした");
  });

  it("並べるときは届いた分のあとに置き、もう届いているものは重ねない", () => {
    const messages = [row("a1"), row("a2", "x", "you")];
    const pending = [
      { id: "a1", body: "a1", created_at: "2026-12-22T10:01:00Z", error: null },
      { id: "a3", body: "まだ", created_at: "2026-12-22T10:01:00Z", error: null },
    ];
    const rows = chatRows(messages, pending, "me");
    expect(rows.map((m) => m.id)).toEqual(["a1", "a2", "a3"]);
    expect(rows[2]).toMatchObject({ sender_id: "me", body: "まだ", outgoing: pending[1] });
    expect(chatRows(messages, [], "me")).toBe(messages);
  });
});

describe("取り直しを始める時刻", () => {
  it("お相手から届いた最後のもの。なければ最初のもの", () => {
    const list = [row("a1"), row("a2", "x", "you"), row("a3")];
    expect(chatCatchUpSince(list, "me")).toBe(list[1]!.created_at);
    expect(chatCatchUpSince([row("a1"), row("a3")], "me")).toBe(row("a1").created_at);
    expect(chatCatchUpSince([], "me")).toBeNull();
  });
});
