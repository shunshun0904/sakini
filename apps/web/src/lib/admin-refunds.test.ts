import { describe, expect, it } from "vitest";
import { refundEstimate } from "./admin-refunds";

const input = (overrides: Partial<Record<"months" | "paid" | "renews" | "withdrawn", string>>) => ({
  months: "12",
  paid: "23760",
  renews: "2027-01-31",
  withdrawn: "2026-03-10",
  ...overrides,
});

describe("運営の画面「返金の計算」（設計判断 132）", () => {
  it("払った額 − 2,980円 × 使った月数 − 事務手数料 1,000円", () => {
    // 期間は 2026-01-31 から。3月10日の退会は、2か月目の途中なので2か月と数える
    const result = refundEstimate(input({}));
    expect(result).toMatchObject({
      kind: "ok",
      months: 12,
      paidYen: 23760,
      usedMonths: 2,
      usedYen: 5960,
      feeYen: 1000,
      refundYen: 16800,
    });
    if (result.kind === "ok") {
      expect(result.periodStart.toISOString()).toBe("2026-01-31T00:00:00.000Z");
    }
  });

  it("退会した日は、その日まで使ったものとして数える（期間の始めの日でも1か月）", () => {
    expect(refundEstimate(input({ withdrawn: "2026-01-31" }))).toMatchObject({
      usedMonths: 1,
      refundYen: 19780,
    });
    // 3か月のプラン：2か月を使い終えた次の日の退会は3か月
    expect(
      refundEstimate({ months: "3", paid: "8040", renews: "2026-04-01", withdrawn: "2026-03-02" }),
    ).toMatchObject({ usedMonths: 3, refundYen: 0 });
  });

  it("友だち紹介の値引きなどで払った額が少ないときは、その額で計算する（0円より少なければ返金なし）", () => {
    expect(refundEstimate(input({ paid: "20780", withdrawn: "2026-08-15" }))).toMatchObject({
      usedMonths: 7,
      refundYen: 0,
    });
  });

  it("月の初めの日でも、日付どおりに月を数える", () => {
    // 期間は 2025-12-01 から 2026-03-01。2026-02-01 の退会は、3か月目の始めの日なので3か月
    expect(
      refundEstimate({ months: "3", paid: "8040", renews: "2026-03-01", withdrawn: "2026-01-31" }),
    ).toMatchObject({ usedMonths: 2, refundYen: 1080 });
    expect(
      refundEstimate({ months: "3", paid: "8040", renews: "2026-03-01", withdrawn: "2026-02-01" }),
    ).toMatchObject({ usedMonths: 3, refundYen: 0 });
    // ありえない日付は受け付けない
    expect(refundEstimate(input({ renews: "2027-02-30" }))).toMatchObject({ kind: "error" });
  });

  it("入れた値の形が違う・月額のプラン・期間の外の退会は、理由を返す", () => {
    expect(refundEstimate(input({ months: "2" }))).toEqual({
      kind: "error",
      message: "プランを選んでください。",
    });
    expect(refundEstimate(input({ months: "1", paid: "2980" }))).toMatchObject({
      kind: "error",
      message: expect.stringContaining("月額のプランは返金しません"),
    });
    expect(refundEstimate(input({ paid: "30000" }))).toMatchObject({ kind: "error" });
    expect(refundEstimate(input({ paid: "abc" }))).toMatchObject({ kind: "error" });
    expect(refundEstimate(input({ renews: "2027/01/31" }))).toMatchObject({ kind: "error" });
    expect(refundEstimate(input({ withdrawn: "2027-01-31" }))).toMatchObject({
      kind: "error",
      message: expect.stringContaining("今の期間"),
    });
    expect(refundEstimate(input({ withdrawn: "2026-01-30" }))).toMatchObject({ kind: "error" });
  });
});
