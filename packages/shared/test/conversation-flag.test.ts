import { describe, expect, it } from "vitest";
import {
  CONVERSATION_FLAG_CATEGORIES,
  CONVERSATION_FLAG_LABELS,
  adminConversationFlagResolveRequestSchema,
} from "../src";
import { Constants } from "../src/database.types";

describe("会話の不適切な内容（設計判断 101）", () => {
  it("種類は DB の enum と同じ5つで、どれにも呼び方がある", () => {
    expect(CONVERSATION_FLAG_CATEGORIES.map((c) => c.value)).toEqual([
      ...Constants.public.Enums.conversation_flag_category,
    ]);
    expect(CONVERSATION_FLAG_LABELS.minor).toBe("18歳未満の疑い");
    expect(CONVERSATION_FLAG_LABELS.solicitation).toBe("勧誘・売り込み");
  });

  it("問題なしとして閉じるときは、利用停止にできない", () => {
    const parse = (body: unknown) => adminConversationFlagResolveRequestSchema.safeParse(body);
    expect(parse({ decision: "resolved", suspendUser: true }).success).toBe(true);
    expect(parse({ decision: "dismissed", suspendUser: false }).success).toBe(true);
    expect(parse({ decision: "dismissed", suspendUser: true }).success).toBe(false);
    expect(parse({ decision: "open", suspendUser: false }).success).toBe(false);
  });
});
