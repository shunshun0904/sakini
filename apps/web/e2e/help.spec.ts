import { HELP_TEXT, helpPath, helpTopics } from "@sakini/shared";
import { expect, test } from "@playwright/test";

/** ヘルプ（設計判断 256）：各画面の「くわしく」や、問い合わせの返事に付けたリンクから、その答えが開く */

test("答えへのリンクで開くと、その答えだけが開いている", async ({ page }) => {
  const [topic] = helpTopics(false);
  const item = topic!.items[1]!;
  await page.goto(helpPath(item.id as Parameters<typeof helpPath>[0]));
  await expect(page.getByRole("heading", { level: 1, name: HELP_TEXT.title })).toBeVisible();
  await expect(page.getByText(item.a[0]!)).toBeVisible();
  await expect(page.locator("details[open]")).toHaveCount(1);
  // ほかの質問は、押すと開く
  const other = topic!.items[0]!;
  await expect(page.getByText(other.a[0]!)).toBeHidden();
  await page.locator("summary", { hasText: other.q }).click();
  await expect(page.getByText(other.a[0]!)).toBeVisible();
});

test("知らない質問の名前なら、どれも開かずに一覧を出す", async ({ page }) => {
  await page.goto("/help?q=unknown");
  await expect(page.getByRole("heading", { level: 1, name: HELP_TEXT.title })).toBeVisible();
  await expect(page.locator("details[open]")).toHaveCount(0);
});

test("トップのフッターから開ける", async ({ page }) => {
  await page.goto("/");
  await page.locator("footer").getByRole("link", { name: HELP_TEXT.title }).click();
  await expect(page).toHaveURL(/\/help$/);
});
