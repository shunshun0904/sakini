import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { AppDownloadLink } from "@/components/app-download-link";
import {
  APP_DOWNLOAD_TEXT,
  androidPackageOf,
  campaignFromSearch,
  googlePlayUrl,
  rememberCampaign,
  rememberedCampaign,
} from "./app-download";

/** ブラウザのタブの中の保存先の代わり */
function fakeStorage(): Pick<Storage, "getItem" | "setItem"> {
  const values = new Map<string, string>();
  return {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => void values.set(key, value),
  };
}

describe("Google Play への入手の案内（設計判断 127）", () => {
  it("パッケージ名として正しいものだけを使う（空・形が違うときはリンクを出さない）", () => {
    expect(androidPackageOf(" jp.example.sakini ")).toBe("jp.example.sakini");
    expect(androidPackageOf(undefined)).toBe("");
    expect(androidPackageOf("")).toBe("");
    expect(androidPackageOf("sakini")).toBe("");
    expect(androidPackageOf("jp.example.sakini&id=x")).toBe("");
  });

  it("Google Play のアプリのページを開き、utm は referrer の中に URL の形で入れる", () => {
    expect(googlePlayUrl("jp.example.sakini", { source: "sakini_web", campaign: "top_hero" })).toBe(
      "https://play.google.com/store/apps/details?id=jp.example.sakini&referrer=utm_source%3Dsakini_web%26utm_campaign%3Dtop_hero",
    );
  });

  it("広告などの utm 付きのリンクから来たら、その値を引き継ぐ（キャンペーンがなければ置き場所の名前）", () => {
    expect(campaignFromSearch("?utm_source=google&utm_campaign=spring-2027", "top_hero")).toEqual({
      source: "google",
      campaign: "spring-2027",
    });
    expect(campaignFromSearch("?utm_source=x_ads", "footer")).toEqual({
      source: "x_ads",
      campaign: "footer",
    });
    // utm_source がない・形が違う（記号・長すぎる）ときは引き継がない
    expect(campaignFromSearch("", "top_hero")).toBeNull();
    expect(campaignFromSearch("?utm_campaign=only", "top_hero")).toBeNull();
    expect(campaignFromSearch("?utm_source=a%26b%3Dc", "top_hero")).toBeNull();
    expect(campaignFromSearch(`?utm_source=${"a".repeat(65)}`, "top_hero")).toBeNull();
    // キャンペーンの形が違うときは、置き場所の名前にする
    expect(campaignFromSearch("?utm_source=google&utm_campaign=<script>", "top_bottom")).toEqual({
      source: "google",
      campaign: "top_bottom",
    });
  });

  it("引き継いだ utm は、ほかのページに移っても使えるようタブの中にしまう（使えないときは使わない）", () => {
    const storage = fakeStorage();
    expect(rememberedCampaign(storage)).toBeNull();
    rememberCampaign({ source: "google", campaign: "spring" }, storage);
    expect(rememberedCampaign(storage)).toEqual({ source: "google", campaign: "spring" });

    const broken = {
      getItem: () => "{壊れた",
      setItem: () => {
        throw new Error("使えない");
      },
    };
    expect(() => rememberCampaign({ source: "google", campaign: "spring" }, broken)).not.toThrow();
    expect(rememberedCampaign(broken)).toBeNull();
    expect(rememberedCampaign({ getItem: () => '{"source":"a b","campaign":"c"}' })).toBeNull();
  });

  it("リンクは新しいタブで Google Play を開き、Google のロゴは使わず文字で出す", () => {
    const button = renderToStaticMarkup(
      createElement(AppDownloadLink, { pkg: "jp.example.sakini", placement: "top_hero" }),
    );
    expect(button).toContain(
      'href="https://play.google.com/store/apps/details?id=jp.example.sakini&amp;referrer=utm_source%3Dsakini_web%26utm_campaign%3Dtop_hero"',
    );
    expect(button).toContain('target="_blank"');
    expect(button).toContain('rel="noopener noreferrer"');
    expect(button).toContain(APP_DOWNLOAD_TEXT.button);
    expect(button).not.toContain("<img");

    const link = renderToStaticMarkup(
      createElement(AppDownloadLink, {
        pkg: "jp.example.sakini",
        placement: "footer",
        variant: "link",
      }),
    );
    expect(link).toContain(APP_DOWNLOAD_TEXT.footer);
    expect(link).toContain("utm_campaign%3Dfooter");
  });
});
