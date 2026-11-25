import { describe, expect, it } from "vitest";
import {
  AFTER_MATCH_RATING_LABELS,
  CONTACT_CATEGORIES,
  FEEDBACK_CATEGORIES,
  WITHDRAWAL_REASONS,
  accountDeleteRequestSchema,
  contactRequestSchema,
  feedbackRequestSchema,
} from "../src";

const MATCH_ID = "22222222-2222-4222-8222-222222222222";

describe("β版の声（設計判断 94）", () => {
  it("ホームのご意見は、種類と5〜1000文字の本文", () => {
    expect(
      feedbackRequestSchema.safeParse({ source: "home", category: "feature", body: "夜も会話して" })
        .success,
    ).toBe(true);
    expect(
      feedbackRequestSchema.safeParse({ source: "home", category: "feature", body: "短い" })
        .success,
    ).toBe(false);
    expect(
      feedbackRequestSchema.safeParse({ source: "home", category: "nope", body: "夜も会話して" })
        .success,
    ).toBe(false);
    expect(FEEDBACK_CATEGORIES.map((c) => c.value)).toEqual([
      "usability",
      "feature",
      "ai",
      "other",
    ]);
  });

  it("本マッチングのあとの一言は、1〜5か答えない（null）。ひとことは任意で500文字まで", () => {
    const ok = (body: unknown) => feedbackRequestSchema.safeParse(body).success;
    expect(
      ok({ source: "after_match", matchId: MATCH_ID, rating: 4, body: "話しやすかった" }),
    ).toBe(true);
    expect(ok({ source: "after_match", matchId: MATCH_ID, rating: null })).toBe(true);
    expect(ok({ source: "after_match", matchId: MATCH_ID, rating: 6 })).toBe(false);
    expect(ok({ source: "after_match", matchId: "nope", rating: 3 })).toBe(false);
    expect(
      ok({ source: "after_match", matchId: MATCH_ID, rating: 3, body: "あ".repeat(501) }),
    ).toBe(false);
    // 利用者は退会の理由や問い合わせの入口では送れない（サーバーだけが書く）
    expect(ok({ source: "withdrawal", reasons: ["price"] })).toBe(false);
    expect(Object.keys(AFTER_MATCH_RATING_LABELS)).toEqual(["1", "2", "3", "4", "5"]);
  });

  it("退会の理由は任意。決まった理由だけを選べ、一言は500文字まで", () => {
    const parse = (body: unknown) => accountDeleteRequestSchema.safeParse(body);
    expect(parse({ acknowledged: true }).success).toBe(true);
    expect(
      parse({ acknowledged: true, reasons: ["price", "other"], comment: "高い" }).success,
    ).toBe(true);
    expect(parse({ acknowledged: true, reasons: ["unknown"] }).success).toBe(false);
    expect(parse({ acknowledged: true, comment: "あ".repeat(501) }).success).toBe(false);
    expect(parse({ reasons: ["price"] }).success).toBe(false);
    expect(new Set(WITHDRAWAL_REASONS.map((r) => r.value)).size).toBe(WITHDRAWAL_REASONS.length);
  });

  it("問い合わせに「ご意見・ご要望」を選べる", () => {
    expect(CONTACT_CATEGORIES.find((c) => c.value === "feedback")?.label).toBe("ご意見・ご要望");
    expect(
      contactRequestSchema.safeParse({
        email: "user@example.com",
        category: "feedback",
        message: "もっと会話を読みたいです",
      }).success,
    ).toBe(true);
  });
});
