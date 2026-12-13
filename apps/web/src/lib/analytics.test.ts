import { describe, expect, it } from "vitest";
import {
  analyticsPageLocation,
  analyticsPath,
  analyticsReferrer,
  gtagScriptUrl,
  isAnalyticsExcluded,
  measurementIdOf,
} from "./analytics";

const ORIGIN = "https://sakini.example.jp";
const UUID = "0b9f6c2e-1a2b-4c3d-8e9f-0123456789ab";

describe("Google アナリティクスに送る内容（設計判断 121）", () => {
  it("測定 ID は G- で始まる英数字だけを受け付ける（画面に埋め込むため）", () => {
    expect(measurementIdOf(" G-ABC123XYZ9 ")).toBe("G-ABC123XYZ9");
    expect(measurementIdOf(undefined)).toBe("");
    expect(measurementIdOf("")).toBe("");
    expect(measurementIdOf("UA-12345-1")).toBe("");
    expect(measurementIdOf("G-ABC');alert(1)//")).toBe("");
    expect(measurementIdOf("g-abc123")).toBe("");
  });

  it("管理画面と運営者の二要素認証では読み込まない", () => {
    expect(isAnalyticsExcluded("/admin")).toBe(true);
    expect(isAnalyticsExcluded("/admin/reports/1")).toBe(true);
    expect(isAnalyticsExcluded("/operator/mfa")).toBe(true);
    // メールのリンクを開いた画面は、URL にリンクのトークンが入る（設計判断 183）
    expect(isAnalyticsExcluded("/auth/confirm")).toBe(true);
    expect(isAnalyticsExcluded("/authors")).toBe(false);
    expect(isAnalyticsExcluded("/administrator")).toBe(false);
    expect(isAnalyticsExcluded("/home")).toBe(false);
    expect(isAnalyticsExcluded("/")).toBe(false);
  });

  it("gtag.js の URL は、最初の HTML の分と画面の中で読み込む分で同じ形にする", () => {
    expect(gtagScriptUrl("G-ABC123XYZ9")).toBe(
      "https://www.googletagmanager.com/gtag/js?id=G-ABC123XYZ9",
    );
  });

  it("お相手・メッセージの番号と招待コードは、決まった文字に置き換える", () => {
    expect(analyticsPath(`/proposals/${UUID}`)).toBe("/proposals/[id]");
    expect(analyticsPath(`/messages/${UUID}`)).toBe("/messages/[matchId]");
    expect(analyticsPath("/invite/ABCD2345")).toBe("/invite/[code]");
    expect(analyticsPath("/proposals")).toBe("/proposals");
    expect(analyticsPath("/messages")).toBe("/messages");
  });

  it("決めた画面のほかでも、UUID の形の部分は置き換える", () => {
    expect(analyticsPath(`/somewhere/${UUID}/detail`)).toBe("/somewhere/[id]/detail");
  });

  it("問い合わせ（? より後ろ）と # は送らない", () => {
    expect(analyticsPath("/login?next=%2Fproposals%2Fabc&email=a%40example.jp")).toBe("/login");
    expect(analyticsPath("/pricing#faq")).toBe("/pricing");
    expect(analyticsPath("")).toBe("/");
  });

  it("URL はプロトコルから始める", () => {
    expect(analyticsPageLocation(ORIGIN, `/messages/${UUID}`)).toBe(`${ORIGIN}/messages/[matchId]`);
    expect(analyticsPageLocation(ORIGIN, "/")).toBe(`${ORIGIN}/`);
  });

  it("広告などのリンクの utm（来た元・媒体・キャンペーン）だけは、決まった形のときに残す（設計判断 129）", () => {
    expect(
      analyticsPageLocation(
        ORIGIN,
        "/",
        "?utm_source=google&utm_medium=cpc&utm_campaign=spring&utm_term=%E5%87%BA%E4%BC%9A%E3%81%84&gclid=abc",
      ),
    ).toBe(`${ORIGIN}/?utm_source=google&utm_medium=cpc&utm_campaign=spring`);
    expect(analyticsPageLocation(ORIGIN, "/pricing", "?utm_source=x_ads")).toBe(
      `${ORIGIN}/pricing?utm_source=x_ads`,
    );
    // 来た元がない・形が違う（メールアドレスなど）ときは、問い合わせを送らない
    expect(analyticsPageLocation(ORIGIN, "/", "?utm_campaign=only")).toBe(`${ORIGIN}/`);
    expect(analyticsPageLocation(ORIGIN, "/", "?utm_source=taro%40example.com")).toBe(`${ORIGIN}/`);
    // 媒体・キャンペーンの形が違えば、その分だけ送らない
    expect(analyticsPageLocation(ORIGIN, "/", "?utm_source=google&utm_campaign=%E7%A7%8B")).toBe(
      `${ORIGIN}/?utm_source=google`,
    );
    expect(analyticsPageLocation(ORIGIN, "/login", "?next=%2Fhome&email=a%40example.jp")).toBe(
      `${ORIGIN}/login`,
    );
  });

  it("参照元は、同じサイトなら置き換えた URL、ほかのサイトならドメインまで", () => {
    expect(analyticsReferrer(`${ORIGIN}/proposals/${UUID}?x=1`, ORIGIN)).toBe(
      `${ORIGIN}/proposals/[id]`,
    );
    expect(analyticsReferrer("https://www.google.com/search?q=sakini", ORIGIN)).toBe(
      "https://www.google.com/",
    );
    expect(analyticsReferrer("", ORIGIN)).toBeUndefined();
    expect(analyticsReferrer("not a url", ORIGIN)).toBeUndefined();
  });
});
