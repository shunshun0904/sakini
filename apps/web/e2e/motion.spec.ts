import { expect, test } from "@playwright/test";

/**
 * 動き（設計判断 116）。ほかの E2E は動きを減らす設定で流すので、ここでは動きありの画面も確かめる。
 * トップの会話の見本（飾りなので読み上げない）は、文字で探す
 */
const FIRST_LINE = "休日はカフェ巡りが好きなんです☕";
const LAST_LINE = "いいですね。ゆっくり話せそうです";
const VERDICT = "お互いのAIが「相性がよさそう」と判断";

test.describe("動きあり", () => {
  test.use({ reducedMotion: "no-preference" });

  test("トップの会話の見本が進んで AIマッチングになり、画面を切り替えても操作できる", async ({
    page,
  }) => {
    await page.goto("/");
    await expect(page.getByText(FIRST_LINE)).toBeVisible();
    // 入力中 → 発言 → …… → 相性の判定 → AIマッチング（ひと回りは 12 秒ほど）
    await expect(page.getByText(LAST_LINE)).toBeVisible({ timeout: 20_000 });
    await expect(page.getByText(VERDICT, { exact: true })).toBeVisible({ timeout: 20_000 });

    // 画面の切り替え（View Transitions）の最中も、リンクとヘッダーが使える
    await page.getByRole("link", { name: "料金プランを見る" }).click();
    await expect(page).toHaveURL(/\/pricing$/);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await page.getByRole("banner").getByRole("link").first().click();
    await expect(page).toHaveURL(/\/$/);
    await expect(page.getByRole("heading", { level: 1, name: /出会う前に/ })).toBeVisible();
  });
});

test("動きを減らす設定では、トップの会話の見本を止めたまま全部見せる", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByText(LAST_LINE)).toBeVisible();
  await expect(page.getByText(VERDICT, { exact: true })).toBeVisible();
});
