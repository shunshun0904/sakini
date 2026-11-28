import { expect, test } from "@playwright/test";
import { loginAsOperator } from "./helpers";

/**
 * β版の達成度（設計判断 138・145）：β版を始める目安は、全国で年齢確認まで済んだ人 300人・うち女性4割。
 * 広告は、はじめは首都圏だけに出すので、その人数も並べる。数え方は lib/beta-readiness.test.ts で確かめている
 */
test("運営は、全国の人数でβ版を始める目安までを見て、広告の配信先（首都圏）の人数も見られる", async ({
  page,
}) => {
  await loginAsOperator(page);
  await page.goto("/admin/beta");
  await expect(page.getByRole("heading", { level: 1, name: "β版の達成度" })).toBeVisible();
  await expect(page.getByText(/全国で年齢確認まで済んだ人が300人/)).toBeVisible();

  const meter = page.getByRole("progressbar", { name: "年齢確認まで済んだ人" });
  await expect(meter).toHaveAttribute("aria-valuemax", "300");
  await expect(page.getByText(/広告の配信先の首都圏では、年齢確認まで済んだ人が/)).toBeVisible();

  // 段ごとの人数は、全国と首都圏の2つ。地域ごとの表の先頭に、首都圏の行
  await expect(page.locator("caption", { hasText: /^全国$/ })).toBeVisible();
  await expect(page.locator("caption", { hasText: "広告の配信先" })).toBeVisible();
  await expect(
    page.getByRole("rowheader", { name: "首都圏（1都3県・広告の配信先）" }),
  ).toBeVisible();
});
