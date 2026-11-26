import { expect, test } from "@playwright/test";

/**
 * 検索への掲載（設計判断 120）。E2E は NEXT_PUBLIC_SITE_INDEXING なしでビルドするので、掲載を始める前の形を確かめる。
 * 始めたときの形（index・サイトマップの中身）は、単体テスト（src/lib/indexing.test.ts）で確かめる
 */
test.describe("検索への掲載（始める前）", () => {
  test("robots.txt は API だけを止め、サイトマップの場所はまだ書かない", async ({ request }) => {
    const response = await request.get("/robots.txt");
    expect(response.status()).toBe(200);
    const body = await response.text();
    expect(body).toContain("Allow: /");
    expect(body).toContain("Disallow: /api/");
    expect(body).not.toContain("Sitemap:");
  });

  test("サイトマップは空", async ({ request }) => {
    const response = await request.get("/sitemap.xml");
    expect(response.status()).toBe(200);
    const body = await response.text();
    expect(body).toContain("<urlset");
    expect(body).not.toContain("<url>");
  });

  test("公開のページも noindex で、正規の URL は問い合わせのない URL", async ({ page }) => {
    await page.goto("/pricing?utm_source=test");
    await expect(page.locator('meta[name="robots"]')).toHaveAttribute(
      "content",
      "noindex, nofollow",
    );
    await expect(page.locator('link[rel="canonical"]')).toHaveAttribute("href", /\/pricing$/);

    await page.goto("/terms?view=app");
    await expect(page.locator('link[rel="canonical"]')).toHaveAttribute("href", /\/terms$/);
  });

  test("ログインの画面は noindex で、正規の URL を持たない", async ({ page }) => {
    await page.goto("/login");
    await expect(page.locator('meta[name="robots"]')).toHaveAttribute(
      "content",
      "noindex, nofollow",
    );
    await expect(page.locator('link[rel="canonical"]')).toHaveCount(0);
  });
});
