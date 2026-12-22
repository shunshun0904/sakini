import { describe, expect, it } from "vitest";
import { applyChatIdea, chatTopicSuggestion } from "../src/chat-topics";
import type { ChatMessage } from "../src/messages";

const HOUR = 3_600_000;
const NOW = Date.parse("2026-12-22T12:00:00Z");
let n = 0;
const said = (sender: string, hoursAgo: number, body = "はい"): ChatMessage => ({
  id: `00000000-0000-4000-8000-${String(++n).padStart(12, "0")}`,
  sender_id: sender,
  body,
  created_at: new Date(NOW - hoursAgo * HOUR).toISOString(),
  hidden_at: null,
  caution: null,
});
const suggest = (...messages: ChatMessage[]) => chatTopicSuggestion(messages, "me", NOW);

describe("やり取りが止まったときの話題の案（設計判断 253）", () => {
  it("お相手のメッセージのあと1日で出す", () => {
    expect(suggest()).toBeNull();
    expect(suggest(said("you", 23))).toBeNull();
    const result = suggest(said("you", 25));
    expect(result?.title).toContain("返事に迷ったら");
    expect(new Set(result?.ideas).size).toBe(3);
  });

  it("自分のメッセージのあとは3日待ち、日をまたいで送り続けているときは出さない", () => {
    expect(suggest(said("you", 200), said("me", 71))).toBeNull();
    expect(suggest(said("you", 200), said("me", 74), said("me", 73))?.title).toContain("軽い質問");
    expect(suggest(said("you", 200), said("me", 110), said("me", 73))).toBeNull();
    // お相手から一度も返事がないとき
    expect(suggest(said("me", 73))).not.toBeNull();
    expect(suggest(said("me", 100), said("me", 73))).toBeNull();
  });

  it("同じやり取りでは同じ案を出し、もう送った文は出さない", () => {
    const last = said("you", 25);
    const first = suggest(last)!;
    expect(suggest(last)).toEqual(first);
    const after = suggest(said("me", 30, first.ideas[0]), last)!;
    expect(after.ideas).not.toContain(first.ideas[0]);
    expect(after.ideas).toHaveLength(3);
  });

  it("案は入力欄に入れ、書きかけの文は消さずに下へ足す", () => {
    const ideas = ["案1", "案2"];
    expect(applyChatIdea("", "案1", ideas)).toBe("案1");
    expect(applyChatIdea("案1", "案2", ideas)).toBe("案2");
    expect(applyChatIdea("お返事ありがとう ", "案1", ideas)).toBe("お返事ありがとう\n案1");
  });
});
