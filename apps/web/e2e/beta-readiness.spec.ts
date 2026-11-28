import { expect, test } from "@playwright/test";
import { loginAsOperator } from "./helpers";

/**
 * β版の達成度（設計判断 138・142）：β版を始める目安は、首都圏で年齢確認まで済んだ人 200人・うち女性4割。
 * 数え方は lib/beta-readiness.test.ts で確かめている。ここでは、運営の画面が首都圏の人数で目安を見せ、
 * 全国の人数も並べることを確かめる
 */
test("運営は、首都圏で年齢確認まで済んだ人の数で、β版を始める目安までを見られる", async ({
  page,
}) => {
  await loginAsOperator(page);
  await page.goto("/admin/beta");
  await expect(page.getByRole("heading", { level: 1, name: "β版の達成度" })).toBeVisible();
  await expect(
    page.getByText(/首都圏（東京・神奈川・埼玉・千葉）で年齢確認まで済んだ人が200人/),
  ).toBeVisible();

  const metro = page.getByRole("progressbar", { name: "首都圏で年齢確認まで済んだ人" });
  await expect(metro).toHaveAttribute("aria-valuemax", "200");
  await expect(page.getByText(/全国では、年齢確認まで済んだ人が/)).toBeVisible();

  // 段ごとの人数は、首都圏と全国の2つ。地域ごとの表の先頭に、首都圏の行
  await expect(
    page.locator("caption", { hasText: "首都圏（東京・神奈川・埼玉・千葉）" }),
  ).toBeVisible();
  await expect(page.locator("caption", { hasText: /^全国$/ })).toBeVisible();
  await expect(page.getByRole("rowheader", { name: "首都圏（1都3県）" })).toBeVisible();
});
