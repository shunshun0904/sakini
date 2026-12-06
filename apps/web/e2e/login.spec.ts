import { expect, test, type Page } from "@playwright/test";
import { LAST_LOGIN_COOKIE, LOGIN_CODE_DIGITS, LOGIN_LINK_TEXT, LOGIN_TEXT } from "@sakini/shared";
import { extractLoginCode, extractLoginLink, uniqueEmail, waitForMail } from "./helpers";

/**
 * ログインのメール（設計判断 183）：確認コードは8桁。リンクは開いただけでは使われず、開いた画面のボタンを
 * 押すと、ブラウザが Supabase に確かめてログインする
 */

/** ログインのあとの画面に移るのを待つ（リンクの URL の問い合わせにも next=/onboarding が入るので、道だけで比べる） */
async function waitForOnboarding(page: Page) {
  await page.waitForURL((url) => url.pathname.startsWith("/onboarding"));
}

async function sendLoginMail(page: Page, email: string) {
  await page.goto("/login");
  await page.getByLabel("メールアドレス").fill(email);
  await page.getByRole("button", { name: "ログイン用のリンクを送る" }).click();
  await expect(page.getByText("メールを送りました")).toBeVisible();
  return waitForMail(email, "ログイン用のリンク");
}

test("メールの8桁の確認コードでログインできる。違うコードでは入れない", async ({ page }) => {
  const email = uniqueEmail("e2e-login-code");
  const mail = await sendLoginMail(page, email);
  const code = extractLoginCode(mail.html);
  expect(code).toHaveLength(LOGIN_CODE_DIGITS);

  const codeInput = page.getByLabel("確認コードでログインする");
  const wrong = String((Number(code) + 1) % 10 ** LOGIN_CODE_DIGITS).padStart(
    LOGIN_CODE_DIGITS,
    "0",
  );
  await codeInput.fill(wrong);
  await page.getByRole("button", { name: "ログインする" }).click();
  await expect(page.getByText(LOGIN_TEXT.codeInvalid)).toBeVisible();

  await codeInput.fill(code);
  await page.getByRole("button", { name: "ログインする" }).click();
  await waitForOnboarding(page);
  // 前回のログインの方法を覚える（設計判断 216）
  const cookies = await page.context().cookies();
  expect(cookies.find((cookie) => cookie.name === LAST_LOGIN_COOKIE)?.value).toBe("email");
});

test("リンクは開いただけでは使われず、ボタンを押すとログインする（先に別のブラウザで開かれても使える）", async ({
  page,
  browser,
}) => {
  const email = uniqueEmail("e2e-login-link");
  const mail = await sendLoginMail(page, email);
  const link = extractLoginLink(mail.html);

  // メールの安全確認の仕組みのように、別のブラウザが先に開く。ボタンは押さない
  const scannerContext = await browser.newContext();
  const scanner = await scannerContext.newPage();
  await scanner.goto(link);
  await expect(scanner.getByRole("heading", { name: LOGIN_LINK_TEXT.loginTitle })).toBeVisible();
  await scannerContext.close();

  // 本人が開いてボタンを押すと、ログインして次の画面へ移る
  await page.goto(link);
  await expect(page.getByText(LOGIN_LINK_TEXT.loginLead)).toBeVisible();
  await page.getByRole("button", { name: LOGIN_LINK_TEXT.loginButton }).click();
  await waitForOnboarding(page);

  // 同じリンクはもう使えない
  await page.goto(link);
  await page.getByRole("button", { name: LOGIN_LINK_TEXT.loginButton }).click();
  await expect(page).toHaveURL(/\/login\?error=link_invalid$/);
  await expect(page.getByText("ログイン用のリンクが無効か、有効期限が切れています")).toBeVisible();
});

test("形の違うリンクは、確かめずにログインの画面へ戻す", async ({ page }) => {
  await page.goto("/auth/confirm?type=email");
  await expect(page).toHaveURL(/\/login\?error=link_invalid$/);
  await page.goto("/auth/confirm?token_hash=abc&type=sms");
  await expect(page).toHaveURL(/\/login\?error=link_invalid$/);
});
