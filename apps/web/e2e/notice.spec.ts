import { expect, test } from "@playwright/test";
import {
  adminClient,
  completeMember,
  loginAsOperator,
  loginWithEmail,
  uniqueEmail,
  waitForMail,
} from "./helpers";

/**
 * 障害などのお知らせ（設計判断 69。設計書「障害時：トップ画面とメールで告知する」）。
 * 運営が出すと、終わりにするまでトップとログイン後の画面の上部に出る。
 * メールは押したときだけ、利用中・お休み中の全員に1回（メールの通知をオフにした人にも）送る。
 */

test.afterEach(async () => {
  // 失敗しても、ほかのテストの画面にお知らせが残らないようにする
  await adminClient()
    .from("site_notices")
    .update({ ended_at: new Date().toISOString() })
    .is("ended_at", null);
});

test("運営が出したお知らせがトップとログイン後の画面に出て、メールで知らせ、終わりにすると消える", async ({
  page,
  browser,
}) => {
  test.setTimeout(120_000);
  // メールの通知をオフにした利用者
  const email = uniqueEmail("e2e-notice");
  const { data: created, error } = await adminClient().auth.admin.createUser({
    email,
    email_confirm: true,
  });
  if (error) throw error;
  await completeMember(created.user.id, "あかり", "female");
  await adminClient()
    .from("profiles")
    .update({ email_notifications: false })
    .eq("user_id", created.user.id);

  // 1. 運営がお知らせを出す
  const operatorContext = await browser.newContext();
  const operator = await operatorContext.newPage();
  await loginAsOperator(operator);
  await operator.goto("/admin/notice");
  await operator.getByLabel(/^見出し/).fill("E2E：つながりにくくなっています");
  await operator
    .getByLabel(/^本文/)
    .fill("ただいま原因を調べています。\n復旧したらお知らせします。");
  await operator.getByRole("button", { name: "お知らせを出す" }).click();
  await expect(operator.getByText("いま出しているお知らせ", { exact: true })).toBeVisible();

  // 2. 未ログインのトップと、ログイン後のホームの上部に出る
  const visitor = await browser.newContext();
  const top = await visitor.newPage();
  await top.goto("/");
  const banner = top.getByRole("region", { name: "お知らせ" });
  await expect(banner.getByText("E2E：つながりにくくなっています")).toBeVisible();
  await expect(banner.getByText(/ただいま原因を調べています。/)).toBeVisible();

  await loginWithEmail(page, email);
  await page.goto("/home");
  await expect(
    page.getByRole("region", { name: "お知らせ" }).getByText("E2E：つながりにくくなっています"),
  ).toBeVisible();

  // 3. メールで知らせる（確かめてから送る。通知をオフにした人にも届く）
  await operator.getByRole("button", { name: "メールで知らせる" }).click();
  await expect(operator.getByText(/メールの通知をオフにした人にも届きます/)).toBeVisible();
  await operator.getByRole("button", { name: /^\d+人に送る$/ }).click();
  await expect(operator.getByText(/^\d+人にメールで知らせました。$/)).toBeVisible();
  const mail = await waitForMail(email, "E2E：つながりにくくなっています");
  expect(mail.text).toContain("ただいま原因を調べています。");
  expect(mail.text).toContain("メールの通知の設定にかかわらずお送りしています");
  // 同じお知らせは、もう一度は送れない
  await expect(operator.getByText(/もう一度は送れません/)).toBeVisible();
  await expect(operator.getByRole("button", { name: "メールで知らせる" })).toHaveCount(0);

  // 4. 終わりにすると、画面から消え、これまでのお知らせに残る
  await operator.getByRole("button", { name: "お知らせを終わりにする" }).click();
  await expect(operator.getByText("いまは、お知らせを出していません。")).toBeVisible();
  await expect(operator.getByText("これまでのお知らせ")).toBeVisible();
  await top.reload();
  await expect(top.getByRole("region", { name: "お知らせ" })).toHaveCount(0);

  await visitor.close();
  await operatorContext.close();
});
