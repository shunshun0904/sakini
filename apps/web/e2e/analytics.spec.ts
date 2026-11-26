import { expect, test } from "@playwright/test";

/**
 * Google アナリティクス（設計判断 121）。E2E は NEXT_PUBLIC_GA_MEASUREMENT_ID なしでビルドするので、入れる前の形を確かめる。
 * 送る URL の作り方は単体テスト（src/lib/analytics.test.ts）、CSP の送り先は src/lib/csp.test.ts で確かめる
 */
test.describe("Google アナリティクス（測定 ID を入れる前）", () => {
  test("GA を読み込まず、CSP にも送り先を足さない", async ({ page }) => {
    const requested: string[] = [];
    page.on("request", (request) => {
      const url = request.url();
      if (url.includes("googletagmanager.com") || url.includes("google-analytics.com")) {
        requested.push(url);
      }
    });

    const response = await page.goto("/");
    const csp = response?.headers()["content-security-policy"] ?? "";
    expect(csp).not.toContain("google-analytics.com");
    expect(csp).not.toContain("googletagmanager.com");

    await page.goto("/pricing");
    expect(requested).toEqual([]);
    expect(await page.evaluate(() => "gtag" in window)).toBe(false);
  });

  test("プライバシーポリシーは、解析ツールへ送っていないと書き、GA の記載を出さない", async ({
    page,
  }) => {
    await page.goto("/privacy");
    await expect(page.getByText("解析ツールや広告事業者へは送信していません")).toBeVisible();
    await expect(page.getByText("Google アナリティクス")).toHaveCount(0);
  });
});
