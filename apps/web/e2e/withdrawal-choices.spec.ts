import { expect, test } from "@playwright/test";
import { PATHS, WITHDRAWAL_CHOICE_TEXT, withdrawalRefundNotice } from "@sakini/shared";
import { adminClient, completeMember, findUserId, loginWithEmail, uniqueEmail } from "./helpers";

/**
 * 退会の手前の画面（設計判断 125。Notion #98）：設定の「退会の手続きへ」を押すと、「お相手探しをお休みする」
 * 「有料会員だけやめる」「退会する」を選ぶ1画面を出す。選ばれたものは、利用者と結び付けずに数える。
 * お休みも有料会員だけやめるも使えない人は、選ぶ画面を出さずに確認へ進む（onboarding.spec.ts の退会のテスト）
 */

const createdIds: string[] = [];

test.afterEach(async () => {
  if (createdIds.length === 0) return;
  const ids = createdIds.splice(0);
  const admin = adminClient();
  await admin.from("subscriptions").delete().in("user_id", ids);
  // 後の日次バッチ（matching.spec.ts）の候補に混ざらないよう、一時停止にする
  await admin
    .from("profiles")
    .update({ status: "paused" })
    .in("user_id", ids)
    .eq("status", "active");
});

/** 指定の時刻より後に、選ばれたもの（choice）が数えられたか */
async function countedChoices(since: string): Promise<string[]> {
  const { data, error } = await adminClient()
    .from("withdrawal_choices")
    .select("choice")
    .gte("created_at", since);
  if (error) throw error;
  return (data ?? []).map((row) => row.choice);
}

test("お休みを選ぶとお休みになり、選んだことが数えられる。次は確認へそのまま進む", async ({
  page,
}) => {
  const email = uniqueEmail("leave-pause");
  await loginWithEmail(page, email);
  const me = await findUserId(email);
  createdIds.push(me);
  await completeMember(me, "しおん", "female");
  const since = new Date(Date.now() - 1000).toISOString();

  await page.goto("/settings");
  await page.getByRole("button", { name: "退会の手続きへ" }).click();
  await expect(page.getByRole("heading", { name: WITHDRAWAL_CHOICE_TEXT.title })).toBeVisible();
  await expect(page.getByRole("button", { name: /^お相手探しをお休みする/ })).toBeVisible();
  await expect(page.getByRole("button", { name: /^退会する/ })).toBeVisible();
  // 有料会員でない人には「有料会員だけやめる」を出さない
  await expect(page.getByText(WITHDRAWAL_CHOICE_TEXT.options.end_membership.label)).toHaveCount(0);

  await page.getByRole("button", { name: /^お相手探しをお休みする/ }).click();
  await expect(page.getByText(WITHDRAWAL_CHOICE_TEXT.paused)).toBeVisible();
  await expect(page.getByRole("switch", { name: /お相手探しをお休みする/ })).toBeChecked();
  const { data: profile } = await adminClient()
    .from("profiles")
    .select("status")
    .eq("user_id", me)
    .single();
  expect(profile?.status).toBe("paused");
  await expect.poll(() => countedChoices(since)).toContain("pause");

  // お休み中で有料会員でもなければ、ほかに選べるものがないので、選ぶ画面を出さずに確認へ進む
  await page.getByRole("button", { name: "退会の手続きへ" }).click();
  await expect(page.getByLabel("退会すると元に戻せないことを理解しました")).toBeVisible();
  await expect(page.getByRole("heading", { name: WITHDRAWAL_CHOICE_TEXT.title })).toHaveCount(0);
});

test("有料会員には「有料会員だけやめる」を出し、「退会する」を選ぶと確認へ進む（長いプランなら返金の目安も出す）", async ({
  page,
}) => {
  const email = uniqueEmail("leave-member");
  await loginWithEmail(page, email);
  const me = await findUserId(email);
  createdIds.push(me);
  await completeMember(me, "はると", "male");
  // アプリの Google Play で12か月のプランを申し込んだ有料会員（決済サービスの通知の代わりに DB へ記録する）。
  // 期間の途中（更新日まで300日）なので、退会の確認に返金の目安を出す（設計判断 133）
  const periodEnd = new Date(Date.now() + 300 * 86_400_000).toISOString();
  const { error } = await adminClient()
    .from("subscriptions")
    .insert({
      user_id: me,
      provider: "google_play",
      subscription_id: `gp_e2e_${Date.now()}`,
      status: "active",
      plan_months: 12,
      current_period_end: periodEnd,
    });
  if (error) throw error;
  const refund = withdrawalRefundNotice({
    status: "active",
    plan_months: 12,
    current_period_end: periodEnd,
  });
  if (!refund) throw new Error("the refund notice should be shown for a 12-month plan");
  const since = new Date(Date.now() - 1000).toISOString();

  await page.goto("/settings");
  await page.getByRole("button", { name: "退会の手続きへ" }).click();
  await expect(page.getByRole("heading", { name: WITHDRAWAL_CHOICE_TEXT.title })).toBeVisible();
  // Google Play で申し込んだ人は、Google Play の定期購入の画面で解約する（設計判断 106）
  await expect(page.getByRole("link", { name: /^有料会員だけやめる/ })).toHaveAttribute(
    "href",
    "https://play.google.com/store/account/subscriptions",
  );

  // 返金の案内は、退会を選んでから（選ぶ画面には出さない）
  await expect(page.getByText(refund.title)).toHaveCount(0);
  await page.getByRole("button", { name: /^退会する/ }).click();
  await expect(page.getByLabel("退会すると元に戻せないことを理解しました")).toBeVisible();
  await expect.poll(() => countedChoices(since)).toContain("withdraw");
  await expect(page.getByText(refund.title)).toBeVisible();
  await expect(page.getByText(refund.text)).toBeVisible();
  await expect(page.getByRole("link", { name: "お問い合わせフォーム" })).toHaveAttribute(
    "href",
    PATHS.contact,
  );

  // ここでは退会しない（確認でやめる）。アカウントはそのまま
  await page.getByRole("button", { name: "やめる", exact: true }).click();
  await expect(page.getByRole("button", { name: "退会の手続きへ" })).toBeVisible();
  const { data: profile } = await adminClient()
    .from("profiles")
    .select("status")
    .eq("user_id", me)
    .single();
  expect(profile?.status).toBe("active");
});
