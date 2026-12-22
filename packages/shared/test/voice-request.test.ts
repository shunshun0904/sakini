import { describe, expect, it } from "vitest";
import { VOICE_REQUEST_TEXT, voiceRequestSchema } from "../src";

const base = { sessionId: "3f1b6a52-7c1e-4a37-9a55-0d8f5a0c1b11", turn: 3 };
const parse = (request: string) => voiceRequestSchema.safeParse({ ...base, request });

describe("「私らしくない」（設計判断 251）", () => {
  it("改行と続いた空白をまとめ、60字まで受け付ける", () => {
    expect(parse("  もう少し\n くだけて話して ").data?.request).toBe("もう少し くだけて話して");
    expect(parse("ゆっくり話してほしい。".repeat(6)).success).toBe(false);
  });

  it("空と、意味のない入力は断る", () => {
    expect(parse("   ").error?.issues[0]?.message).toBe(VOICE_REQUEST_TEXT.empty);
    expect(parse("ああああああああ").success).toBe(false);
  });

  it("読み上げの名前には、発言の始めだけを入れる", () => {
    expect(VOICE_REQUEST_TEXT.openLabel("あ".repeat(30))).toBe(
      `「${"あ".repeat(20)}…」は私らしくない`,
    );
  });
});
