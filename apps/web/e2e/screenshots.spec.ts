import { expect, test } from "@playwright/test";
import { choose, ensureOperator, findUserId, loginWithEmail, uniqueEmail } from "./helpers";

/**
 * 主要画面のスクリーンショット（資料・レビュー用）。通常のテストでは動かさない。
 *   SCREENSHOTS_DIR=./screenshots pnpm --filter @sakini/web e2e -g スクリーンショット
 */
const dir = process.env.SCREENSHOTS_DIR;

test.describe("スクリーンショット", () => {
  test.skip(!dir, "SCREENSHOTS_DIR を指定したときだけ撮る");

  test("登録からホームまでの主要画面", async ({ page, browser }) => {
    const shot = (name: string) => page.screenshot({ path: `${dir}/${name}.png`, fullPage: true });
    const email = uniqueEmail("shot");

    await page.goto("/");
    await shot("01-top");
    await loginWithEmail(page, email);
    await shot("02-consent");
    for (const checkbox of await page.getByRole("checkbox").all()) await checkbox.check();
    await page.getByRole("button", { name: "同意して次へ" }).click();
    await page.getByLabel("都道府県").selectOption({ label: "東京都" });
    await shot("03-area");
    await page.getByRole("button", { name: "次へ" }).click();

    await choose(page, /^書類の種類/, "運転免許証");
    await page.getByLabel(/^生年月日/).fill("1995-04-01");
    await page.getByLabel(/^書類の画像/).setInputFiles("e2e/fixtures/sample-id.jpg");
    await page.getByLabel(/^顔認証の自撮り/).setInputFiles("e2e/fixtures/sample-photo.jpg");
    await shot("04-age");
    await page.getByRole("button", { name: "提出する" }).click();
    await expect(page).toHaveURL(/\/onboarding\/profile$/);
    await shot("05-questionnaire");

    // 質問票は API で埋める（画面の操作は onboarding.spec.ts で確かめている）
    const answers = {
      display_name: "ひより",
      gender: "female",
      seeking_gender: "male",
      occupation: "employee",
      marital_history: "never",
      has_children: "none",
      smoking: "never",
      drinking: "sometimes",
      holidays: "weekends",
      interests: ["travel", "gourmet", "art"],
      self_intro:
        "都内でデザインの仕事をしています。休日はカフェ巡りや美術館に行くことが多いです。",
      partner_age_range: { min: 28, max: 40 },
      partner_prefectures: ["13", "14"],
      partner_smoking: "prefer_non_smoker",
      wants_children: "yes",
      children_dealbreaker: false,
      marriage_intent: "within_3_years",
      life_priorities: ["family", "work"],
      money_style: "balanced",
      weekend_style: "both",
      contact_frequency: "few_days",
      housework: "discuss",
      relationship_pace: "normal",
      tone: "polite",
      message_length: "medium",
      emoji: "sometimes",
      humor: "medium",
    };
    const saved = await page.request.put("/api/questionnaire", { data: { answers } });
    expect(saved.status()).toBe(200);

    await page.goto("/onboarding/agent");
    await page.getByRole("button", { name: "あなたのAIを作る" }).click();
    await expect(page.getByText("テスト相手：ミナト")).toBeVisible();
    await shot("06-agent");
    await page.getByRole("link", { name: "このAIではじめる" }).click();
    await expect(page).toHaveURL(/\/onboarding\/age$/);
    await shot("07-age-pending");

    await ensureOperator("ops-e2e@example.com");
    const userId = await findUserId(email);
    const operatorContext = await browser.newContext();
    const operator = await operatorContext.newPage();
    await loginWithEmail(operator, "ops-e2e@example.com");
    await operator.goto("/admin");
    await operator.screenshot({ path: `${dir}/08-admin.png`, fullPage: true });
    await operator.goto("/admin/age-verifications");
    const card = operator.locator("section", { hasText: userId });
    await expect(card.getByRole("img", { name: "提出された書類" })).toBeVisible();
    await card.screenshot({ path: `${dir}/09-admin-review.png` });
    await card.getByRole("button", { name: "承認" }).click();
    await expect(operator.locator("section", { hasText: userId })).toHaveCount(0);
    await operatorContext.close();

    await page.goto("/onboarding");
    await expect(page).toHaveURL(/\/home$/);
    await shot("10-home");
    await page.goto("/settings");
    await shot("11-settings");
  });
});
