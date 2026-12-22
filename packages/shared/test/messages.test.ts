import { describe, expect, it } from "vitest";
import {
  CHAT_EVENTS,
  MESSAGE_CAUTION_NOTES,
  chatEventMessageId,
  chatTopic,
  firstMessageIdeas,
  mergeChatMessages,
  messageCautionNote,
  messageSendErrorText,
  replaceChatMessage,
  type ChatMessage,
} from "../src/messages";

function message(id: string, createdAt: string, overrides: Partial<ChatMessage> = {}): ChatMessage {
  return {
    id,
    sender_id: "u1",
    body: id,
    created_at: createdAt,
    hidden_at: null,
    caution: null,
    ...overrides,
  };
}

describe("本マッチング後のメッセージ", () => {
  it("届いたメッセージは重複を除いて時刻順に加え、新しいものがなければ元の配列のまま", () => {
    const prev = [message("a", "2026-11-24T10:00:00Z"), message("c", "2026-11-24T10:02:00Z")];
    const merged = mergeChatMessages(prev, [
      message("b", "2026-11-24T10:01:00Z"),
      message("c", "2026-11-24T10:02:00Z"),
    ]);
    expect(merged.map((m) => m.id)).toEqual(["a", "b", "c"]);
    expect(mergeChatMessages(prev, [message("a", "2026-11-24T10:00:00Z")])).toBe(prev);
  });

  it("運営が非表示にしたメッセージは、同じ id のものを差し替える", () => {
    const prev = [message("a", "2026-11-24T10:00:00Z"), message("b", "2026-11-24T10:01:00Z")];
    const next = replaceChatMessage(prev, {
      ...message("b", "2026-11-24T10:01:00Z"),
      body: "このメッセージは運営が非表示にしました",
      hidden_at: "2026-11-24T11:00:00Z",
    });
    expect(next[0]).toBe(prev[0]);
    expect(next[1]).toMatchObject({ hidden_at: "2026-11-24T11:00:00Z" });
  });

  it("最初のメッセージの例に、自分とお相手の名前を入れる", () => {
    const ideas = firstMessageIdeas("ゆうた", "あやね");
    expect(ideas).toHaveLength(3);
    expect(ideas[0]).toContain("はじめまして、ゆうたです！");
    expect(ideas[1]).toContain("あやねさんは");
  });

  it("送れなかった理由を、回数の制限・終了した本マッチング・そのほかで分ける", () => {
    expect(messageSendErrorText({ hint: "rate_limited", code: "P0001" })).toContain("続けて送信");
    expect(messageSendErrorText({ code: "42501" })).toContain("終了している");
    expect(messageSendErrorText({ code: "08006" })).toContain("通信状態を確認");
  });
});

describe("やり取りの受け取り（Realtime の Broadcast。設計判断 179）", () => {
  const match = "3A7C0001-0000-0000-0000-000000000001";
  const user = "9B000002-0000-0000-0000-000000000002";

  it("チャンネルは本マッチングと受け取る人の id から作り、DB と同じく小文字にそろえる", () => {
    expect(chatTopic(match, user)).toBe(
      "chat:3a7c0001-0000-0000-0000-000000000001:9b000002-0000-0000-0000-000000000002",
    );
  });

  it("知らせの名前は DB のトリガーと同じ", () => {
    expect(CHAT_EVENTS).toEqual({ created: "message_created", updated: "message_updated" });
  });

  it("知らせからメッセージの id だけを取り出し、形が違えば null", () => {
    const id = "9be00001-0000-0000-0000-000000000001";
    expect(chatEventMessageId({ id })).toBe(id);
    expect(chatEventMessageId({ id: "not-a-uuid" })).toBeNull();
    expect(chatEventMessageId({ id: 1 })).toBeNull();
    expect(chatEventMessageId({})).toBeNull();
    expect(chatEventMessageId(null)).toBeNull();
    expect(chatEventMessageId("9be00001-0000-0000-0000-000000000001")).toBeNull();
  });
});

describe("メッセージの注意（詐欺・勧誘の対策）", () => {
  it("お相手から届いた注意つきのメッセージにだけ、注意を出す", () => {
    const money = message("a", "2026-11-24T10:00:00Z", { sender_id: "u2", caution: "money" });
    expect(messageCautionNote(money, "u1")).toBe(MESSAGE_CAUTION_NOTES.money);
    const external = message("b", "2026-11-24T10:00:00Z", { sender_id: "u2", caution: "external" });
    expect(messageCautionNote(external, "u1")).toBe(MESSAGE_CAUTION_NOTES.external);
    // 番号・書類の聞き出し（設計判断 156）
    const identity = message("c", "2026-11-24T10:00:00Z", { sender_id: "u2", caution: "identity" });
    expect(messageCautionNote(identity, "u1")).toBe(MESSAGE_CAUTION_NOTES.identity);
    expect(MESSAGE_CAUTION_NOTES.identity).toContain("送ったり教えたりしないでください");
    // 対価を伴う交際の誘い（設計判断 254）
    const compensated = message("d", "2026-12-22T10:00:00Z", {
      sender_id: "u2",
      caution: "compensated",
    });
    expect(messageCautionNote(compensated, "u1")).toBe(MESSAGE_CAUTION_NOTES.compensated);
    expect(MESSAGE_CAUTION_NOTES.compensated).toContain("規約で禁止している");
  });

  it("自分が送ったもの、注意のないもの、運営が非表示にしたものには出さない", () => {
    expect(
      messageCautionNote(message("a", "2026-11-24T10:00:00Z", { caution: "money" }), "u1"),
    ).toBeNull();
    expect(
      messageCautionNote(message("b", "2026-11-24T10:00:00Z", { sender_id: "u2" }), "u1"),
    ).toBeNull();
    expect(
      messageCautionNote(
        message("c", "2026-11-24T10:00:00Z", {
          sender_id: "u2",
          caution: "money",
          hidden_at: "2026-11-24T11:00:00Z",
        }),
        "u1",
      ),
    ).toBeNull();
  });
});
