import { PATHS } from "@sakini/shared";
import { afterEach, describe, expect, it, vi } from "vitest";
import robots from "@/app/robots";
import sitemap from "@/app/sitemap";
import { INDEXABLE_PATHS, publicPageMetadata, siteIndexingEnabled } from "./indexing";

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("検索への掲載（設計判断 120）", () => {
  it("既定では載せない（公開のページも noindex）", () => {
    vi.stubEnv("NEXT_PUBLIC_SITE_INDEXING", "");
    expect(siteIndexingEnabled()).toBe(false);
    expect(publicPageMetadata(PATHS.pricing, { title: "料金プラン" })).toEqual({
      title: "料金プラン",
      robots: { index: false, follow: false },
      alternates: { canonical: "/pricing" },
    });
  });

  it('"true" のときだけ、公開のページを載せる', () => {
    vi.stubEnv("NEXT_PUBLIC_SITE_INDEXING", "yes");
    expect(siteIndexingEnabled()).toBe(false);
    vi.stubEnv("NEXT_PUBLIC_SITE_INDEXING", "true");
    expect(siteIndexingEnabled()).toBe(true);
    expect(publicPageMetadata(PATHS.top).robots).toEqual({ index: true, follow: true });
    expect(publicPageMetadata(PATHS.top).alternates).toEqual({ canonical: "/" });
  });

  it("載せるのは公開のページだけ（ログイン後・管理画面・ログイン・登録の手続き・招待は入れない）", () => {
    expect([...INDEXABLE_PATHS].sort()).toEqual(
      [
        "/",
        "/pricing",
        "/try",
        "/promise",
        "/about",
        "/safety",
        "/help",
        "/terms",
        "/privacy",
        "/commerce",
        "/contact",
        "/account-deletion",
      ].sort(),
    );
    for (const path of [
      PATHS.login,
      PATHS.onboarding,
      PATHS.waitlist,
      PATHS.home,
      PATHS.proposals,
      PATHS.messages,
      PATHS.mypage,
      PATHS.settings,
      PATHS.admin,
      PATHS.operatorMfa,
      PATHS.emailChanged,
      PATHS.unavailable,
    ]) {
      expect(INDEXABLE_PATHS as readonly string[]).not.toContain(path);
    }
  });

  it("robots.txt は API だけを止め、掲載を始めたらサイトマップの場所を書く", () => {
    vi.stubEnv("NEXT_PUBLIC_SITE_URL", "https://sakini.example.jp");
    vi.stubEnv("NEXT_PUBLIC_SITE_INDEXING", "");
    expect(robots()).toEqual({ rules: { userAgent: "*", allow: "/", disallow: "/api/" } });
    vi.stubEnv("NEXT_PUBLIC_SITE_INDEXING", "true");
    expect(robots()).toEqual({
      rules: { userAgent: "*", allow: "/", disallow: "/api/" },
      sitemap: "https://sakini.example.jp/sitemap.xml",
    });
  });

  it("サイトマップは、掲載を始めるまで空。始めたら公開のページの絶対 URL", () => {
    vi.stubEnv("NEXT_PUBLIC_SITE_URL", "https://sakini.example.jp/");
    vi.stubEnv("NEXT_PUBLIC_SITE_INDEXING", "");
    expect(sitemap()).toEqual([]);
    vi.stubEnv("NEXT_PUBLIC_SITE_INDEXING", "true");
    const urls = sitemap().map((entry) => entry.url);
    expect(urls).toHaveLength(INDEXABLE_PATHS.length);
    expect(urls).toContain("https://sakini.example.jp/");
    expect(urls).toContain("https://sakini.example.jp/pricing");
    expect(urls.every((url) => url.startsWith("https://sakini.example.jp/"))).toBe(true);
  });
});
