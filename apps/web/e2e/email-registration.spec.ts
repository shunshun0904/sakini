import { expect, test } from "@playwright/test";
import {
  ALL_AGREEMENTS,
  EMAIL_REGISTRATION_TEXT,
  LOGIN_LINK_TEXT,
  PATHS,
  TERMS_VERSION,
} from "@sakini/shared";
import {
  adminClient,
  dropEmail,
  extractLoginLink,
  loginWithEmail,
  uniqueEmail,
  waitForMail,
} from "./helpers";

/**
 * メールアドレスのない人（LINE・X などのログイン。設計判断 211）：登録の手続きの最初に、メールアドレスの登録の
 * 画面だけになる（同意の API でも止める）。入れたメールアドレスに確認のメールが届き、ボタンを押すと登録が済んで、
 * 同意の画面へ進める
 */
test("メールアドレスのない人は、確認のメールのボタンで登録してから同意へ進む", async ({
  page,
  browser,
}) => {
  const admin = adminClient();
  const loginEmail = uniqueEmail("e2e-noemail");
  const newEmail = uniqueEmail("e2e-register");
  const takenEmail = uniqueEmail("e2e-register-taken");
  const { data: created, error } = await admin.auth.admin.createUser({
    email: loginEmail,
    email_confirm: true,
  });
  if (error) throw error;
  const { error: takenError } = await admin.auth.admin.createUser({
    email: takenEmail,
    email_confirm: true,
  });
  if (takenError) throw takenError;

  await loginWithEmail(page, loginEmail);
  await page.waitForURL((url) => url.pathname === PATHS.consent);
  dropEmail(created.user.id);

  // 登録の手続きは、メールアドレスの登録の画面から始まる。同意などの画面を直に開いても戻る
  for (const path of [PATHS.onboarding, PATHS.consent, PATHS.area, PATHS.home]) {
    await page.goto(path);
    await page.waitForURL((url) => url.pathname === PATHS.email);
  }
  await expect(page.getByRole("heading", { name: EMAIL_REGISTRATION_TEXT.title })).toBeVisible();
  await expect(page.getByText(EMAIL_REGISTRATION_TEXT.lead)).toBeVisible();

  // 同意の API でも止める（画面を通さずに送っても進めない）
  const consent = await page.request.post("/api/consent", {
    data: { termsVersion: TERMS_VERSION, agreements: ALL_AGREEMENTS },
  });
  expect(consent.status()).toBe(403);
  expect(((await consent.json()) as { error: { message: string } }).error.message).toBe(
    "先にメールアドレスを登録してください",
  );

  // 設定は開ける（ログアウトや退会のため）。メールアドレスは「未登録」で、登録の画面への入口がある
  await page.goto(PATHS.settings);
  await expect(page.getByText("未登録", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "メールアドレスを変更する" })).toHaveCount(0);
  await page.getByRole("link", { name: "メールアドレスの登録へ" }).click();
  await page.waitForURL((url) => url.pathname === PATHS.email);

  // 形が違う・ほかの人が使っているメールアドレスでは登録できない（使っているかどうかは伝えない）
  const input = page.getByLabel(EMAIL_REGISTRATION_TEXT.label);
  const submit = page.getByRole("button", { name: EMAIL_REGISTRATION_TEXT.submit });
  await input.fill("register@");
  await submit.click();
  await expect(page.getByText("メールアドレスの形式が正しくありません")).toBeVisible();
  await input.fill(takenEmail);
  await submit.click();
  await expect(page.getByText(/^このメールアドレスでは登録できません。/)).toBeVisible();

  // 確認のメールを送る。確かめるまでは、メールアドレスのないまま
  await input.fill(newEmail);
  await submit.click();
  await expect(page.getByText(EMAIL_REGISTRATION_TEXT.sent(newEmail))).toBeVisible();
  await page.reload();
  await expect(page.getByText(EMAIL_REGISTRATION_TEXT.pending(newEmail))).toBeVisible();

  // 届くのは登録の文面（メールアドレスの変更の文面ではない）。リンクは登録のもの
  const mail = await waitForMail(newEmail, "メールアドレスの確認");
  expect(mail.html).toContain("メールアドレスの登録の確認");
  expect(mail.html).not.toContain("メールアドレスの変更の確認");
  const link = extractLoginLink(mail.html);
  expect(link).toContain("type=email_change");
  expect(link).toContain("purpose=register");

  // アプリの人のように、ログインしていない別のブラウザで開いても登録できる。開いただけでは登録されない
  const otherContext = await browser.newContext();
  const other = await otherContext.newPage();
  await other.goto(link);
  await expect(
    other.getByRole("heading", { name: LOGIN_LINK_TEXT.emailRegisterTitle }),
  ).toBeVisible();
  const { data: opened } = await admin.auth.admin.getUserById(created.user.id);
  expect(opened.user?.email ?? "").toBe("");
  await other.getByRole("button", { name: LOGIN_LINK_TEXT.emailRegisterButton }).click();
  await expect(other).toHaveURL(/\/email-changed\?status=registered$/);
  await expect(other.getByText(EMAIL_REGISTRATION_TEXT.done)).toBeVisible();
  await expect(other.getByText(EMAIL_REGISTRATION_TEXT.doneApp)).toBeVisible();
  const { data: registered } = await admin.auth.admin.getUserById(created.user.id);
  expect(registered.user?.email).toBe(newEmail);
  // 登録の続き（同意の画面）へ進める
  await other.getByRole("link", { name: EMAIL_REGISTRATION_TEXT.continue }).click();
  await other.waitForURL((url) => url.pathname === PATHS.consent);
  // 同じリンクはもう使えない。登録の画面へ案内する
  await other.goto(link);
  await other.getByRole("button", { name: LOGIN_LINK_TEXT.emailRegisterButton }).click();
  await expect(other).toHaveURL(/\/email-changed\?status=invalid&purpose=register$/);
  await expect(other.getByText(EMAIL_REGISTRATION_TEXT.invalid)).toBeVisible();
  await otherContext.close();

  // はじめのブラウザでも、登録の画面は開けなくなり、同意の画面へ進む。設定に登録したメールアドレスが出る
  await page.goto(PATHS.email);
  await page.waitForURL((url) => url.pathname === PATHS.consent);
  await page.goto(PATHS.settings);
  await expect(page.getByText(newEmail, { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "メールアドレスを変更する" })).toBeVisible();
});
