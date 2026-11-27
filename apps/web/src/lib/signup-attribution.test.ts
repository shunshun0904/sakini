import { encodeAttributionCookie } from "@sakini/shared";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const { signupAttributionOf } = await import("./signup-attribution");

const NOW = Date.UTC(2026, 10, 27, 3, 0, 0);
const DAY = 86_400_000;

describe("登録の同意で記録する来た元（設計判断 129）", () => {
  it("Web は proxy が Cookie にしまったものだけを使い、送られてきた値は使わない", () => {
    const cookie = encodeAttributionCookie(
      { source: "google", medium: "cpc", campaign: "spring" },
      NOW - DAY,
    );
    expect(signupAttributionOf("cookie", cookie, { source: "forged", medium: "x" }, NOW)).toEqual({
      platform: "web",
      source: "google",
      medium: "cpc",
      campaign: "spring",
      landedAt: NOW - DAY,
    });
    expect(signupAttributionOf("cookie", undefined, { source: "forged" }, NOW)).toBeNull();
    // 30日を過ぎた Cookie は使わない
    const old = encodeAttributionCookie(
      { source: "google", medium: null, campaign: null },
      NOW - 31 * DAY,
    );
    expect(signupAttributionOf("cookie", old, undefined, NOW)).toBeNull();
  });

  it("アプリは、Google Play の参照元から読んで送ってきた値を使う（Cookie は見ない）", () => {
    const cookie = encodeAttributionCookie({ source: "google", medium: null, campaign: null }, NOW);
    expect(
      signupAttributionOf(
        "bearer",
        cookie,
        { source: "google-play", medium: "organic", landedAt: "2026-11-25T03:00:00.000Z" },
        NOW,
      ),
    ).toEqual({
      platform: "app",
      source: "google-play",
      medium: "organic",
      campaign: null,
      landedAt: Date.UTC(2026, 10, 25, 3, 0, 0),
    });
    // 入れた時刻がなければ、いまを使う
    expect(signupAttributionOf("bearer", undefined, { source: "x_ads" }, NOW)).toMatchObject({
      platform: "app",
      landedAt: NOW,
    });
    expect(signupAttributionOf("bearer", cookie, undefined, NOW)).toBeNull();
  });
});
