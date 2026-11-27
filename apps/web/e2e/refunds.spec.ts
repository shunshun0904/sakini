import { expect, test } from "@playwright/test";
import { loginAsOperator } from "./helpers";

/**
 * 運営の画面「返金の計算」（設計判断 132・133）：3・6・12か月のプランの期間の途中で退会した人への返金の額を、
 * 規約の式で出す。入れた値は画面の中だけで計算し、どこにも送らない（URL にも出さない。設計判断 115）
 */
test("運営は、返金の額を規約の式で出せる（入れた値は送らない）", async ({ page }) => {
  await loginAsOperator(page);
  await page.goto("/admin/refunds");
  await expect(page.getByRole("heading", { level: 1, name: "返金の計算" })).toBeVisible();
  await expect(
    page.getByText("払った額・次の更新日・退会した日を入れると、返金額を出します。"),
  ).toBeVisible();

  // 期間は 2026年1月31日から。3月10日の退会は2か月目の途中なので2か月と数える
  await page.getByLabel("プラン").selectOption("12");
  await page.getByLabel("払った額（円・税込み）").fill("23760");
  await page.getByLabel("次の更新日（今の期間の終わり）").fill("2027-01-31");
  await page.getByLabel("退会した日").fill("2026-03-10");
  await expect(page.getByRole("heading", { name: "返金額：16,800円" })).toBeVisible();
  await expect(page.getByText("2026年1月31日")).toBeVisible();
  await expect(page.getByText("2か月（1か月に満たない日は1か月）")).toBeVisible();
  expect(page.url()).not.toContain("23760");

  // 期間の外の退会は、理由を出す
  await page.getByLabel("退会した日").fill("2027-02-01");
  await expect(
    page.getByText(
      "退会した日が、今の期間（前の更新日から次の更新日の前日まで）の中にありません。",
    ),
  ).toBeVisible();
  await expect(page.getByRole("heading", { name: /^返金額：/ })).toHaveCount(0);
});
