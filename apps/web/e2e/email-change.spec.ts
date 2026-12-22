import { expect, test } from "@playwright/test";
import {
  EMAIL_CHANGE_TEXT,
  LOGIN_LINK_TEXT,
  SIGNED_OUT_TEXT,
  SIGN_OUT_ALL_TEXT,
} from "@sakini/shared";
import {
  adminClient,
  completeMember,
  extractLoginLink,
  loginWithEmail,
  runSql,
  uniqueEmail,
  waitForMail,
} from "./helpers";

/**
 * メールアドレスの変更（設計判断 82）：設定で新しいメールアドレスを入れ、届いたメールのボタンで確かめると変わる。
 * 前のメールアドレスにお知らせが届き、新しいメールアドレスでログインできる
 */
test("設定から新しいメールアドレスで確かめて変えると、前のアドレスにお知らせが届き、新しいアドレスでログインできる", async ({
  page,
  browser,
}) => {
  const admin = adminClient();
  const oldEmail = uniqueEmail("e2e-email-old");
  const newEmail = uniqueEmail("e2e-email-new");
  const takenEmail = uniqueEmail("e2e-email-taken");
  const { data: created, error } = await admin.auth.admin.createUser({
    email: oldEmail,
    email_confirm: true,
  });
  if (error) throw error;
  await completeMember(created.user.id, "みなみ", "female");
  const { error: takenError } = await admin.auth.admin.createUser({
    email: takenEmail,
    email_confirm: true,
  });
  if (takenError) throw takenError;

  await loginWithEmail(page, oldEmail);
  await page.goto("/settings");
  await page.getByRole("button", { name: "メールアドレスを変更する" }).click();
  const input = page.getByLabel(EMAIL_CHANGE_TEXT.label);

  // 今と同じ・ほかの人が使っているアドレスには変えない（使っているかどうかは伝えない）
  await input.fill(oldEmail);
  await page.getByRole("button", { name: EMAIL_CHANGE_TEXT.submit }).click();
  await expect(page.getByText(EMAIL_CHANGE_TEXT.same)).toBeVisible();
  await input.fill(takenEmail);
  await page.getByRole("button", { name: EMAIL_CHANGE_TEXT.submit }).click();
  await expect(page.getByText("このメールアドレスには変更できません。")).toBeVisible();

  // 新しいアドレスに確認のメールを送る。確かめるまでは前のアドレスのまま
  await input.fill(newEmail);
  await page.getByRole("button", { name: EMAIL_CHANGE_TEXT.submit }).click();
  await expect(page.getByText(EMAIL_CHANGE_TEXT.sent(newEmail))).toBeVisible();
  await page.reload();
  await expect(page.getByText(EMAIL_CHANGE_TEXT.pending(newEmail))).toBeVisible();
  await expect(page.getByText(oldEmail, { exact: true })).toBeVisible();

  // 届いたメールのボタンで開き、開いた画面のボタンを押す（アプリの人のように、ログインしていない別のブラウザで
  // 開いても変わる）。開いただけでは変わらない（メールの安全確認の仕組みが先に開いても、リンクは残る。設計判断 183）
  const mail = await waitForMail(newEmail, "メールアドレスの確認");
  const link = extractLoginLink(mail.html);
  expect(link).toContain("type=email_change");
  // メールアドレスのある人の変更なので、登録（設計判断 211）のリンクではない
  expect(link).not.toContain("purpose=register");
  const otherContext = await browser.newContext();
  const other = await otherContext.newPage();
  await other.goto(link);
  await expect(
    other.getByRole("heading", { name: LOGIN_LINK_TEXT.emailChangeTitle }),
  ).toBeVisible();
  const { data: opened } = await admin.auth.admin.getUserById(created.user.id);
  expect(opened.user?.email).toBe(oldEmail);
  await other.getByRole("button", { name: LOGIN_LINK_TEXT.emailChangeButton }).click();
  await expect(other).toHaveURL(/\/email-changed$/);
  await expect(other.getByText("メールアドレスを変更しました")).toBeVisible();
  // 同じリンクはもう使えない
  await other.goto(link);
  await other.getByRole("button", { name: LOGIN_LINK_TEXT.emailChangeButton }).click();
  await expect(other).toHaveURL(/\/email-changed\?status=invalid$/);
  await expect(other.getByText("リンクが無効か、有効期限が切れています")).toBeVisible();
  await otherContext.close();

  // 前のアドレスに、変わったことのお知らせが届く
  const notice = await waitForMail(oldEmail, "メールアドレスが変わりました");
  expect(notice.text).toContain(newEmail);

  // 設定に新しいアドレスが出る。ログアウトして、新しいアドレスでログインし直せる
  await page.reload();
  await expect(page.getByText(newEmail, { exact: true })).toBeVisible();
  await expect(page.getByText(EMAIL_CHANGE_TEXT.pending(newEmail))).toHaveCount(0);
  await page.getByRole("button", { name: "ログアウト", exact: true }).click();
  await loginWithEmail(page, newEmail);
  await page.goto("/settings");
  await expect(page.getByText(newEmail, { exact: true })).toBeVisible();

  // 後の実行の日次バッチに混ざらないよう、一時停止にする
  await admin.from("profiles").update({ status: "paused" }).eq("user_id", created.user.id);
});

test("ログインの画面に、メールアドレスを使えなくなったときの案内を出す", async ({ page }) => {
  await page.goto("/login");
  await expect(page.getByText(EMAIL_CHANGE_TEXT.lost)).toBeVisible();
  await expect(page.getByRole("main").getByRole("link", { name: "お問い合わせ" })).toHaveAttribute(
    "href",
    "/contact",
  );
});

test("ログインから時間がたった端末では、ログインし直すまでメールアドレスを変えられず、すべての端末からログアウトできる", async ({
  page,
  browser,
}) => {
  const admin = adminClient();
  const email = uniqueEmail("e2e-email-guard");
  const { data: created, error } = await admin.auth.admin.createUser({
    email,
    email_confirm: true,
  });
  if (error) throw error;
  await completeMember(created.user.id, "みなみ", "female");
  await loginWithEmail(page, email);
  runSql(
    `update auth.sessions set created_at = now() - interval '1 hour' where user_id = '${created.user.id}'`,
  );

  // 同じ人への送信は1秒に1回まで（config.toml の max_frequency）。続けてログインできるよう、送った時刻を消す
  const allowResend = () =>
    runSql(`update auth.users set recovery_sent_at = null where id = '${created.user.id}'`);

  // 変更の前に、ログインし直してもらう（設計判断 238）
  await page.goto("/settings");
  await page.getByRole("button", { name: "メールアドレスを変更する" }).click();
  await page.getByLabel(EMAIL_CHANGE_TEXT.label).fill(uniqueEmail("e2e-email-guard-new"));
  await page.getByRole("button", { name: EMAIL_CHANGE_TEXT.submit }).click();
  await expect(page.getByText(EMAIL_CHANGE_TEXT.relogin)).toBeVisible();
  const { data: unchanged } = await admin.auth.admin.getUserById(created.user.id);
  expect(unchanged.user?.new_email).toBeFalsy();
  await page.getByRole("button", { name: EMAIL_CHANGE_TEXT.reloginSubmit }).click();
  await expect(page).toHaveURL(/\/login\?signed_out=1&next=(\/|%2F)settings$/);

  // 2つのブラウザでログインし、片方から、すべての端末をログアウトする
  allowResend();
  await loginWithEmail(page, email);
  const otherContext = await browser.newContext();
  const other = await otherContext.newPage();
  allowResend();
  await loginWithEmail(other, email);
  await page.goto("/settings");
  await page.getByRole("button", { name: SIGN_OUT_ALL_TEXT.submit }).click();
  await expect(page.getByText(SIGNED_OUT_TEXT)).toBeVisible();
  await other.goto("/settings");
  await expect(other).toHaveURL(/\/login/);
  await otherContext.close();

  await admin.from("profiles").update({ status: "paused" }).eq("user_id", created.user.id);
});
