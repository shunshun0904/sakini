import { expect, test } from "@playwright/test";
import { adminClient, completeMember, loginWithEmail, uniqueEmail } from "./helpers";

/**
 * 動き（設計判断 116）。ほかの E2E は動きを減らす設定で流すので、ここでは動きありの画面も確かめる。
 * トップの会話の見本（飾りなので読み上げない）は、文字で探す
 */
const FIRST_LINE = "休日はカフェ巡りが好きなんです☕";
const LAST_LINE = "いいですね。ゆっくり話せそうです";
const VERDICT = "会話を読んで、決めるのはあなた";

test.describe("動きあり", () => {
  test.use({ reducedMotion: "no-preference" });

  test("トップの会話の見本が進んで「いいね」まで行き、画面を切り替えても操作できる", async ({
    page,
  }) => {
    await page.goto("/");
    await expect(page.getByText(FIRST_LINE)).toBeVisible();
    // 入力中 → 発言 → ……（1日目・2日目）→ 会話は続く → 読んで「いいね」（ひと回りは 12 秒ほど）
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

  test("下のタブで画面を切り替えられる（選んだタブの札がすべって移る）", async ({ page }) => {
    const admin = adminClient();
    const email = uniqueEmail("e2e-motion");
    const { data, error } = await admin.auth.admin.createUser({ email, email_confirm: true });
    if (error) throw error;
    try {
      await completeMember(data.user.id, "ゆい", "female");
      await loginWithEmail(page, email);
      await page.goto("/home");
      const tabs = page.getByRole("navigation", { name: "メイン" });
      await expect(tabs.getByRole("link", { name: "ホーム" })).toHaveAttribute(
        "aria-current",
        "page",
      );

      await tabs.getByRole("link", { name: "お相手" }).click();
      await expect(page).toHaveURL(/\/proposals$/);
      await expect(page.getByRole("heading", { level: 1, name: "お相手" })).toBeVisible();
      await expect(tabs.getByRole("link", { name: "お相手" })).toHaveAttribute(
        "aria-current",
        "page",
      );

      await tabs.getByRole("link", { name: "マイページ" }).click();
      await expect(page).toHaveURL(/\/mypage$/);
      await tabs.getByRole("link", { name: "ホーム" }).click();
      await expect(page).toHaveURL(/\/home$/);
      await expect(
        page.getByRole("heading", { level: 1, name: /今夜もAIがお相手と話します/ }),
      ).toBeVisible();
    } finally {
      // 後の日次バッチのお相手に混ざらないよう、お休みにする
      await admin.from("profiles").update({ status: "paused" }).eq("user_id", data.user.id);
    }
  });
});

test("動きを減らす設定では、トップの会話の見本を止めたまま全部見せる", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByText(LAST_LINE)).toBeVisible();
  await expect(page.getByText(VERDICT, { exact: true })).toBeVisible();
});
