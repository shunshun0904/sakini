import { describe, expect, it } from "vitest";
import {
  ACTIVITY_TOUCH_INTERVAL_MS,
  PENDING_LIMIT_TEXT,
  isActivityStale,
  pendingLimitReached,
} from "../src/matching-limits";

describe("毎晩のAIの会話の上限（設計判断 124）", () => {
  const now = Date.parse("2026-11-26T12:00:00Z");

  it("開いたことは1時間に1回だけ記録する（記録がなければ記録する）", () => {
    expect(isActivityStale(null, now)).toBe(true);
    expect(isActivityStale(undefined, now)).toBe(true);
    expect(isActivityStale("壊れた値", now)).toBe(true);
    expect(isActivityStale("2026-11-26T11:30:00Z", now)).toBe(false);
    expect(isActivityStale(new Date(now - ACTIVITY_TOUCH_INTERVAL_MS).toISOString(), now)).toBe(
      true,
    );
  });

  it("返事を待っているAIマッチングが上限に達したかを判定する", () => {
    expect(pendingLimitReached(5, 5)).toBe(true);
    expect(pendingLimitReached(6, 5)).toBe(true);
    expect(pendingLimitReached(4, 5)).toBe(false);
    expect(pendingLimitReached(5, null)).toBe(false);
    expect(pendingLimitReached(0, 0)).toBe(false);
    expect(PENDING_LIMIT_TEXT.body).toContain("返事をすると");
  });
});
