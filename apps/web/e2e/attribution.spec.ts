import { expect, test } from "@playwright/test";
import { ATTRIBUTION_COOKIE } from "@sakini/shared";
import { adminClient, findUserId, loginAsOperator, loginWithEmail, uniqueEmail } from "./helpers";

/**
 * 広告の効果測定（Notion #12。設計判断 129）：utm 付きのリンクで来て登録すると、来た元・媒体・キャンペーンを登録に
 * 結び付けて記録し、運営の画面「広告・キャンペーン」に数が出る。最後に来た広告で数える。
 * 細かい数え方（同意のし直し・30日・退会・利用開始と有料会員）は DB のテスト（signup_attributions）と、
 * @sakini/shared の attribution のテストで確かめる
 */

test("広告のリンクから来て登録すると、最後に来た広告で数え、運営の画面に出る", async ({
  browser,
}) => {
  // ほかのテストの記録と混ざらないよう、来た元を実行ごとに変える
  const source = `e2e-${Date.now()}`;
  const context = await browser.newContext();
  const page = await context.newPage();

  // 形が違う utm（メールアドレスなど）では覚えない
  await page.goto("/?utm_source=taro%40example.com");
  expect((await context.cookies()).some((c) => c.name === ATTRIBUTION_COOKIE)).toBe(false);

  // はじめの広告で来て、別の広告で来なおし、ほかのページを見てから登録する
  await page.goto(`/?utm_source=${source}&utm_medium=display&utm_campaign=first`);
  await page.goto(`/pricing?utm_source=${source}&utm_medium=cpc&utm_campaign=second`);
  await page.goto("/safety");
  const stored = (await context.cookies()).find((c) => c.name === ATTRIBUTION_COOKIE);
  expect(stored?.httpOnly).toBe(true);

  const email = uniqueEmail("e2e-attr");
  await loginWithEmail(page, email);
  await expect(page).toHaveURL(/\/onboarding\/consent$/);
  for (const checkbox of await page.getByRole("checkbox").all()) await checkbox.check();
  await page.getByRole("button", { name: "同意して次へ" }).click();
  await expect(page).toHaveURL(/\/onboarding\/area$/);

  const userId = await findUserId(email);
  const { data, error } = await adminClient()
    .from("signup_attributions")
    .select("platform, source, medium, campaign, landed_at, activated_at, paid_at")
    .eq("user_id", userId)
    .single();
  if (error) throw error;
  expect(data).toMatchObject({
    platform: "web",
    source,
    medium: "cpc",
    campaign: "second",
    activated_at: null,
    paid_at: null,
  });
  expect(data.landed_at).not.toBeNull();
  // 記録したら、覚えておいた来た元を消す
  expect((await context.cookies()).some((c) => c.name === ATTRIBUTION_COOKIE)).toBe(false);
  await context.close();

  // 運営の画面「広告・キャンペーン」に、その来た元が1人として出る（誰が登録したかは出さない）
  const operatorContext = await browser.newContext();
  const operator = await operatorContext.newPage();
  await loginAsOperator(operator);
  await operator.goto("/admin/campaigns");
  await expect(
    operator.getByRole("heading", { level: 1, name: "広告・キャンペーン" }),
  ).toBeVisible();
  const row = operator.getByRole("row", { name: new RegExp(source) });
  await expect(row).toHaveCount(1);
  await expect(row.getByRole("rowheader")).toHaveText(`${source}cpc・second・Web`);
  await expect(row.getByRole("cell")).toHaveText(["1", "0（0%）", "0（0%）"]);
  await expect(operator.getByText(email)).toHaveCount(0);
  await operatorContext.close();
});
