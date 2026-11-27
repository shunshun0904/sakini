import { describe, expect, it } from "vitest";
import {
  ATTRIBUTION_WINDOW_DAYS,
  attributionFromQuery,
  consentRequestSchema,
  decodeAttributionCookie,
  encodeAttributionCookie,
  isWithinAttributionWindow,
  TERMS_VERSION,
} from "../src";

const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.UTC(2026, 10, 27, 3, 0, 0);

describe("広告の来た元（utm。設計判断 129）", () => {
  it("Web の URL とアプリの install referrer のどちらの形からも読む", () => {
    expect(
      attributionFromQuery("?utm_source=google&utm_medium=cpc&utm_campaign=spring-2027"),
    ).toEqual({ source: "google", medium: "cpc", campaign: "spring-2027" });
    // Google Play の参照元は「?」なし。広告のない入れ方も来た元として読む
    expect(attributionFromQuery("utm_source=google-play&utm_medium=organic")).toEqual({
      source: "google-play",
      medium: "organic",
      campaign: null,
    });
    // URL の形にした値と、ほかの問い合わせが混ざっていても読む
    expect(attributionFromQuery("?ref=a&utm_source=x_ads&utm_campaign=winter%2E1")).toEqual({
      source: "x_ads",
      medium: null,
      campaign: "winter.1",
    });
  });

  it("来た元がない・形が違うときは使わない。媒体とキャンペーンは、形が違えばないものとする", () => {
    expect(attributionFromQuery("")).toBeNull();
    expect(attributionFromQuery("?utm_campaign=only")).toBeNull();
    expect(attributionFromQuery("?utm_source=")).toBeNull();
    expect(attributionFromQuery("?utm_source=a%26b")).toBeNull();
    expect(attributionFromQuery("?utm_source=taro%40example.com")).toBeNull();
    expect(attributionFromQuery(`?utm_source=${"a".repeat(65)}`)).toBeNull();
    expect(attributionFromQuery("?utm_source=%E0%A4%A")).toBeNull();
    expect(attributionFromQuery("?utm_source=google&utm_medium=<b>&utm_campaign=秋")).toEqual({
      source: "google",
      medium: null,
      campaign: null,
    });
    // 同じ名前が2つあれば、最初のものを使う
    expect(attributionFromQuery("?utm_source=first&utm_source=second")?.source).toBe("first");
  });

  it("Cookie にしまい、30日の間だけ読み戻す（最後に来た広告で上書きするのは proxy）", () => {
    const landedAt = NOW - 3 * DAY;
    const value = encodeAttributionCookie(
      { source: "google", medium: "cpc", campaign: null },
      landedAt,
    );
    expect(decodeAttributionCookie(value, NOW)).toEqual({
      source: "google",
      medium: "cpc",
      campaign: null,
      landedAt: Math.floor(landedAt / 1000) * 1000,
    });

    const old = encodeAttributionCookie(
      { source: "google", medium: null, campaign: null },
      NOW - (ATTRIBUTION_WINDOW_DAYS * DAY + 1000),
    );
    expect(decodeAttributionCookie(old, NOW)).toBeNull();
    const future = encodeAttributionCookie(
      { source: "google", medium: null, campaign: null },
      NOW + DAY,
    );
    expect(decodeAttributionCookie(future, NOW)).toBeNull();
  });

  it("書き換えられた Cookie や壊れた Cookie は使わない", () => {
    expect(decodeAttributionCookie(undefined, NOW)).toBeNull();
    expect(decodeAttributionCookie("{壊れた", NOW)).toBeNull();
    expect(decodeAttributionCookie("null", NOW)).toBeNull();
    const t = Math.floor(NOW / 1000);
    expect(
      decodeAttributionCookie(JSON.stringify({ s: "a b", m: null, c: null, t }), NOW),
    ).toBeNull();
    expect(
      decodeAttributionCookie(JSON.stringify({ s: "a", m: "<x>", c: null, t }), NOW),
    ).toBeNull();
    expect(
      decodeAttributionCookie(JSON.stringify({ s: "a", m: null, c: null, t: "1" }), NOW),
    ).toBeNull();
    expect(decodeAttributionCookie(JSON.stringify({ s: "a", t }), NOW)).toEqual({
      source: "a",
      medium: null,
      campaign: null,
      landedAt: t * 1000,
    });
  });

  it("期間の境目：30日ちょうどまでは数え、時計の少しのずれは許す", () => {
    expect(isWithinAttributionWindow(NOW - ATTRIBUTION_WINDOW_DAYS * DAY, NOW)).toBe(true);
    expect(isWithinAttributionWindow(NOW - ATTRIBUTION_WINDOW_DAYS * DAY - 1, NOW)).toBe(false);
    expect(isWithinAttributionWindow(NOW + 60 * 1000, NOW)).toBe(true);
    expect(isWithinAttributionWindow(NOW + 10 * 60 * 1000, NOW)).toBe(false);
  });

  it("アプリは登録の同意に来た元を付けられる（形が違えば受け付けない）", () => {
    const base = {
      termsVersion: TERMS_VERSION,
      agreements: {
        terms: true,
        privacy: true,
        ai_proxy_conversation: true,
        conversation_log_sharing: true,
        llm_data_transfer: true,
        message_review: true,
      },
    } as const;
    expect(consentRequestSchema.safeParse(base).success).toBe(true);
    expect(
      consentRequestSchema.safeParse({
        ...base,
        attribution: {
          source: "google-play",
          medium: "organic",
          campaign: null,
          landedAt: "2026-11-20T01:02:03.000Z",
        },
      }).success,
    ).toBe(true);
    expect(
      consentRequestSchema.safeParse({ ...base, attribution: { source: "a b" } }).success,
    ).toBe(false);
    expect(
      consentRequestSchema.safeParse({
        ...base,
        attribution: { source: "google", landedAt: "きのう" },
      }).success,
    ).toBe(false);
  });
});
