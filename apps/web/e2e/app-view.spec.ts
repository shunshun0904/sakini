import { expect, test } from "@playwright/test";

/**
 * スマホアプリ用の表示（設計判断 70）。アプリは、規約・プライバシーポリシー・運営者情報・お問い合わせ・
 * 安全への取り組み・アカウントの削除・ヘルプだけを
 * ?view=app で開く。上下のメニュー（料金プランなどへのリンク）を出さず、画面の中のリンクもアプリ用の表示のまま。
 * ストアの決まりで、アプリからストアの課金以外の支払いへ導けない（リンク先から支払いに行き着くのも不可）ため。
 */

const APP_PAGES = [
  { path: "/terms", title: "利用規約" },
  { path: "/privacy", title: "プライバシーポリシー" },
  { path: "/about", title: "運営者情報" },
  { path: "/contact", title: "お問い合わせ" },
  { path: "/safety", title: "安全への取り組み" },
  { path: "/account-deletion", title: "アカウントの削除（退会）" },
  { path: "/help", title: "ヘルプ" },
];

test.describe("スマホアプリ用の表示", () => {
  test("規約などは上下のメニューを出さず、料金プランへ移るリンクがない", async ({ page }) => {
    for (const { path, title } of APP_PAGES) {
      await page.goto(`${path}?view=app`);
      await expect(page.getByRole("heading", { level: 1, name: title })).toBeVisible();
      await expect(page.locator("footer")).toHaveCount(0);
      await expect(page.getByRole("link", { name: "料金プラン" })).toHaveCount(0);
      await expect(page.getByRole("link", { name: "ログイン" })).toHaveCount(0);
      // 画面の中のリンクは、どれもアプリ用の表示のまま（運営者情報 → お問い合わせ）
      const hrefs = await page
        .locator("a[href]")
        .evaluateAll((links) => links.map((a) => a.getAttribute("href") ?? ""));
      for (const href of hrefs) {
        // 同じ画面の見出しへ移るだけのリンク（ヘルプの見出し）は除く
        if (!href.startsWith("#")) expect(href, `${path} のリンク`).toMatch(/[?&]view=app([&#]|$)/);
      }
    }
    await page.goto("/about?view=app");
    await page.getByRole("link", { name: "お問い合わせフォーム" }).click();
    await expect(page).toHaveURL(/\/contact\?view=app$/);
    await expect(page.locator("footer")).toHaveCount(0);
  });

  test("?view=app がないときと、決めた画面のほかでは、普段の表示のまま", async ({ page }) => {
    await page.goto("/terms");
    await expect(page.locator("footer").getByRole("link", { name: "料金プラン" })).toBeVisible();
    // 料金プランは、?view=app を付けてもアプリ用の表示にしない（アプリからは開かない）
    await page.goto("/pricing?view=app");
    await expect(page.locator("footer")).toBeVisible();
  });

  test("外から見出しを送っても、アプリ用の表示にはならない", async ({ request }) => {
    for (const path of ["/pricing", "/terms"]) {
      const response = await request.get(path, { headers: { "x-sakini-view": "app" } });
      expect(response.ok()).toBe(true);
      expect(await response.text(), path).toContain("<footer");
    }
  });
});
