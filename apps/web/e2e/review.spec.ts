import { expect, test } from "@playwright/test";
import { TERMS_VERSION } from "@sakini/shared";
import {
  adminClient,
  completeMember,
  findUserId,
  loginAsOperator,
  loginWithEmail,
  uniqueEmail,
  waitForMail,
  choose,
} from "./helpers";

/**
 * 審査の却下と出し直し、ログアウト（テストの抜けを埋める。Notion #66）。
 * 年齢確認は書類と自撮りを出し直せ（ポーズは新しくなる）、写真は別の写真を登録し直せる。
 */

test("年齢確認を却下されたら、理由のメールが届き、ポーズを選び直して出し直し、承認される", async ({
  page,
  browser,
}) => {
  const email = uniqueEmail("e2e-review-age");
  await loginWithEmail(page, email);
  const userId = await findUserId(email);
  // 同意と居住地は済んだところから始める（その画面は onboarding.spec.ts で確かめている）
  const { error } = await adminClient()
    .from("profiles")
    .update({
      consented_at: new Date().toISOString(),
      terms_version: TERMS_VERSION,
      prefecture: "13",
    })
    .eq("user_id", userId);
  if (error) throw error;

  const submit = async () => {
    await page.goto("/onboarding/age");
    await expect(page.getByRole("note", { name: "自撮りのポーズ" })).toBeVisible();
    await choose(page, /^書類の種類/, "運転免許証");
    await page.getByLabel(/^生年月日/).fill("1996-06-06");
    await page.getByLabel(/^書類の画像/).setInputFiles("e2e/fixtures/sample-id.jpg");
    await page.getByLabel(/^顔認証の自撮り/).setInputFiles("e2e/fixtures/sample-photo.jpg");
    await page.getByRole("button", { name: "提出する" }).click();
    await expect(page).toHaveURL(/\/onboarding\/profile$/);
  };
  // 申請すると、指定したポーズは使い終わる（出し直すときは、ポーズを選び直す）
  const challenges = async () => {
    const { count } = await adminClient()
      .from("selfie_challenges")
      .select("user_id", { count: "exact", head: true })
      .eq("user_id", userId);
    return count ?? 0;
  };

  await submit();
  expect(await challenges()).toBe(0);

  // 運営者が理由を選んで却下する
  const operatorContext = await browser.newContext();
  const operator = await operatorContext.newPage();
  await loginAsOperator(operator);
  await operator.goto("/admin/age-verifications");
  const card = operator.locator("section", { hasText: userId });
  await card.getByRole("button", { name: "却下" }).click();
  await card.getByRole("button", { name: "画像が不鮮明で読み取れない" }).click();
  await card.getByRole("button", { name: "却下する" }).click();
  await expect(operator.locator("section", { hasText: userId })).toHaveCount(0);

  // 本人に理由のメールが届き、年齢確認の画面で理由を見て出し直せる
  const mail = await waitForMail(email, "年齢確認をやり直してください");
  expect(mail.text).toContain("理由：画像が不鮮明で読み取れない");
  await page.goto("/onboarding/age");
  await expect(page.getByText("提出いただいた書類・自撮りでは確認できませんでした")).toBeVisible();
  await expect(page.getByText("理由：画像が不鮮明で読み取れない")).toBeVisible();
  expect(await challenges()).toBe(1);
  await submit();

  // 運営者が承認すると、ホームに入れる状態になる
  await operator.goto("/admin/age-verifications");
  await operator
    .locator("section", { hasText: userId })
    .getByRole("button", { name: "承認" })
    .click();
  await expect(operator.locator("section", { hasText: userId })).toHaveCount(0);
  await operatorContext.close();
  await waitForMail(email, "年齢確認が完了しました");

  // 記録は2件（却下と承認）。却下の理由も残る
  const { data: rows } = await adminClient()
    .from("age_verifications")
    .select("status, reject_reason, selfie_pose")
    .eq("user_id", userId)
    .order("created_at");
  expect(rows?.map(({ status, reject_reason }) => ({ status, reject_reason }))).toEqual([
    { status: "rejected", reject_reason: "画像が不鮮明で読み取れない" },
    { status: "approved", reject_reason: null },
  ]);
  // どちらの申請にも、そのとき指定したポーズが記録されている
  expect(rows?.every((r) => r.selfie_pose !== null)).toBe(true);
});

test("写真を却下されたら、却下と表示されてメールが届き、別の写真を登録し直せる", async ({
  page,
  browser,
}) => {
  const email = uniqueEmail("e2e-review-photo");
  const { data: created, error } = await adminClient().auth.admin.createUser({
    email,
    email_confirm: true,
  });
  if (error) throw error;
  const userId = created.user.id;
  await completeMember(userId, "はると", "male");

  await loginWithEmail(page, email);
  await page.goto("/onboarding/profile?step=photos");
  await page.locator('input[type="file"]').setInputFiles("e2e/fixtures/sample-photo.jpg");
  await expect(page.getByText("審査待ち")).toBeVisible();

  // 運営者が却下する
  const operatorContext = await browser.newContext();
  const operator = await operatorContext.newPage();
  await loginAsOperator(operator);
  await operator.goto("/admin/photos");
  const card = operator.locator("section", { hasText: userId });
  await card.getByRole("button", { name: "却下" }).click();
  await card.getByRole("button", { name: "プロフィール写真として不適切" }).click();
  await card.getByRole("button", { name: "却下する" }).click();
  await expect(operator.locator("section", { hasText: userId })).toHaveCount(0);
  await operatorContext.close();

  const mail = await waitForMail(email, "写真が承認されませんでした");
  expect(mail.text).toContain("理由：プロフィール写真として不適切");

  // 本人の画面では「却下」と出て、別の写真を登録し直せる（審査待ちになる）
  await page.reload();
  await expect(page.getByText("却下", { exact: true })).toBeVisible();
  await page.locator('input[type="file"]').setInputFiles("e2e/fixtures/sample-photo.jpg");
  await expect(page.getByText("審査待ち")).toBeVisible();
  const { data: rows } = await adminClient()
    .from("photos")
    .select("review_status")
    .eq("user_id", userId)
    .order("created_at");
  expect(rows?.map((r) => r.review_status)).toEqual(["rejected", "pending"]);
});

test("ログアウトするとトップに戻り、ログインが要る画面と API は使えなくなる", async ({ page }) => {
  const email = uniqueEmail("e2e-logout");
  const { data: created, error } = await adminClient().auth.admin.createUser({
    email,
    email_confirm: true,
  });
  if (error) throw error;
  await completeMember(created.user.id, "ゆい", "female");

  await loginWithEmail(page, email);
  await page.goto("/settings");
  await page.getByRole("button", { name: "ログアウト" }).click();
  await expect(page).toHaveURL(/\/$/);

  await page.goto("/home");
  await expect(page).toHaveURL(/\/login\?next=%2Fhome$/);
  // この端末のセッションは消えていて、API も使えない
  // （すぐにログインし直すと、Supabase の認証がメールの送りすぎとして断るため、ここでは確かめない）
  const response = await page.request.get("/api/referrals/me");
  expect(response.status()).toBe(401);
});
