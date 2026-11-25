import { describe, expect, it } from "vitest";
import { COMPATIBILITY_TEXT, compatibilityPercent, proposalView } from "../src/proposals";

const NOW = new Date("2026-11-25T12:00:00Z");
const FUTURE = "2026-11-27T12:00:00Z";
const PAST = "2026-11-25T11:59:00Z";

describe("proposalView", () => {
  it("マッチが成立していれば、状態にかかわらず matched", () => {
    expect(proposalView({ status: "accepted", expiresAt: PAST, matchId: "m1" }, NOW)).toBe(
      "matched",
    );
  });

  it("マッチングが終了していれば ended", () => {
    expect(
      proposalView(
        { status: "accepted", expiresAt: FUTURE, matchId: "m1", matchStatus: "closed" },
        NOW,
      ),
    ).toBe("ended");
  });

  it("未回答は期限までは回答待ち、過ぎたら期限切れ", () => {
    expect(proposalView({ status: "pending", expiresAt: FUTURE, matchId: null }, NOW)).toBe(
      "awaiting_you",
    );
    expect(proposalView({ status: "pending", expiresAt: PAST, matchId: null }, NOW)).toBe(
      "expired",
    );
  });

  it("「会ってみたい」と答えた後は、相手の回答を見せず期限まで待つ", () => {
    expect(proposalView({ status: "accepted", expiresAt: FUTURE, matchId: null }, NOW)).toBe(
      "awaiting_partner",
    );
    expect(proposalView({ status: "accepted", expiresAt: PAST, matchId: null }, NOW)).toBe(
      "not_matched",
    );
  });

  it("見送りと期限切れはそのまま", () => {
    expect(proposalView({ status: "declined", expiresAt: FUTURE, matchId: null }, NOW)).toBe(
      "declined",
    );
    expect(proposalView({ status: "expired", expiresAt: FUTURE, matchId: null }, NOW)).toBe(
      "expired",
    );
  });
});

describe("compatibilityPercent", () => {
  it("判定の点数の平均（0〜1）を整数の％にする", () => {
    expect(compatibilityPercent(0.825)).toBe(83);
    expect(compatibilityPercent(0.75)).toBe(75);
    expect(compatibilityPercent("0.650")).toBe(65); // numeric が文字列で返るとき
    expect(COMPATIBILITY_TEXT.label(83)).toBe("相性 83%");
  });

  it("値がない・数でないときは null（％を出さない）", () => {
    expect(compatibilityPercent(null)).toBeNull();
    expect(compatibilityPercent(undefined)).toBeNull();
    expect(compatibilityPercent("")).toBeNull();
    expect(compatibilityPercent("abc")).toBeNull();
  });

  it("0〜1 の外は端にそろえる", () => {
    expect(compatibilityPercent(1.2)).toBe(100);
    expect(compatibilityPercent(-0.1)).toBe(0);
  });
});
