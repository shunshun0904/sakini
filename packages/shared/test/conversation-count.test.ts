import { describe, expect, it } from "vitest";
import { CONVERSATION_COUNT_TEXT } from "../src/conversation-count";

describe("ホームの「AIが話したお相手」（設計判断 126）", () => {
  it("人数で出す", () => {
    expect(CONVERSATION_COUNT_TEXT.value(0)).toBe("0人");
    expect(CONVERSATION_COUNT_TEXT.value(12)).toBe("12人");
  });
});
