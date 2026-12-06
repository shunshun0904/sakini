import { expect, test, type Page } from "@playwright/test";
import {
  LAST_LOGIN_COOKIE,
  LAST_LOGIN_TEXT,
  LINE_LOGIN_TEXT,
  SIGNED_OUT_TEXT,
} from "@sakini/shared";
import { loginWithEmail, uniqueEmail } from "./helpers";

/**
 * 前回のログインの方法（設計判断 216）：このブラウザの Cookie に方法の名前だけを覚え、ログインの画面の上に案内を、
 * その方法の入力の欄・ボタンの上に印を出す。前回と違う方法で新しいアカウントの登録を始めたら、同意の画面で注意を出し、
 * 「ログアウトして◯◯でログインし直す」で前の方法に戻せる。同意すると、注意はもう出さない。
 * ほかのサービスのアカウントから戻ったときに覚えることは、e2e/line-login.spec.ts で確かめる
 */

async function lastLoginCookie(page: Page) {
  return (await page.context().cookies()).find((cookie) => cookie.name === LAST_LOGIN_COOKIE);
}

async function rememberAs(page: Page, baseURL: string | undefined, value: string) {
  await page
    .context()
    .addCookies([{ name: LAST_LOGIN_COOKIE, value, url: baseURL ?? "http://localhost:3000" }]);
}

/** 印のすぐ下にあるもの（印は、その方法の入力の欄・ボタンの直前に置く） */
function badgeTarget(page: Page) {
  return page
    .getByText(LAST_LOGIN_TEXT.badge, { exact: true })
    .locator("xpath=../following-sibling::*[1]");
}

test("メールでログインすると前回の方法を覚え、ログインの画面に案内と印を出す", async ({ page }) => {
  await page.goto("/login");
  await expect(page.getByText(/^前回は/)).toHaveCount(0);
  await expect(page.getByText(LAST_LOGIN_TEXT.badge, { exact: true })).toHaveCount(0);

  await loginWithEmail(page, uniqueEmail("e2e-last-login"));
  const cookie = await lastLoginCookie(page);
  expect(cookie?.value).toBe("email");
  // ブラウザ（メールのコード・リンク）とサーバー（ほかのサービスから戻ったとき）の両方で書くので httpOnly にしない
  expect(cookie?.httpOnly).toBe(false);
  expect(cookie?.sameSite).toBe("Lax");
  expect(cookie?.expires).toBeGreaterThan(Date.now() / 1000 + 360 * 24 * 60 * 60);

  await page.goto("/login");
  await expect(page.getByText(LAST_LOGIN_TEXT.notice("email"))).toBeVisible();
  await expect(page.getByText(LAST_LOGIN_TEXT.badge, { exact: true })).toHaveCount(1);
  await expect(badgeTarget(page).getByLabel("メールアドレス")).toBeVisible();
});

test("前回の方法の印は、その方法のボタンの上に付け、いま使えない方法は出さない", async ({
  page,
  baseURL,
}) => {
  await rememberAs(page, baseURL, "line");
  await page.goto("/login");
  await expect(page.getByText(LAST_LOGIN_TEXT.notice("line"))).toBeVisible();
  await expect(badgeTarget(page)).toHaveAccessibleName(LINE_LOGIN_TEXT.button);

  // E2E では Google のログインを止めている（scripts/setup-env.sh）
  await rememberAs(page, baseURL, "google");
  await page.goto("/login");
  await expect(page.getByText(/^前回は/)).toHaveCount(0);
  await expect(page.getByText(LAST_LOGIN_TEXT.badge, { exact: true })).toHaveCount(0);

  // 形の違う値は読まない
  await rememberAs(page, baseURL, "unknown");
  await page.goto("/login");
  await expect(page.getByText(/^前回は/)).toHaveCount(0);
});

test("前回と違う方法で新しく登録すると同意の画面で注意を出し、ログアウトして前の方法に戻せる", async ({
  page,
  baseURL,
}) => {
  await rememberAs(page, baseURL, "line");
  await loginWithEmail(page, uniqueEmail("e2e-last-login-switch"));
  await expect(page).toHaveURL(/\/onboarding\/consent$/);
  await expect(page.getByText(LAST_LOGIN_TEXT.otherAccount("line"))).toBeVisible();
  expect((await lastLoginCookie(page))?.value).toBe("email.line");

  await page.getByRole("button", { name: LAST_LOGIN_TEXT.switchBack("line") }).click();
  await page.waitForURL(
    (url) => url.pathname === "/login" && url.searchParams.get("signed_out") === "1",
  );
  await expect(page.getByText(SIGNED_OUT_TEXT)).toBeVisible();
  await expect(page.getByText(LAST_LOGIN_TEXT.notice("line"))).toBeVisible();
  await expect(badgeTarget(page)).toHaveAccessibleName(LINE_LOGIN_TEXT.button);
  expect((await lastLoginCookie(page))?.value).toBe("line");
});

test("同意すると、前回と違う方法でのログインの注意はもう出さない", async ({ page, baseURL }) => {
  await rememberAs(page, baseURL, "line");
  await loginWithEmail(page, uniqueEmail("e2e-last-login-settle"));
  await expect(page).toHaveURL(/\/onboarding\/consent$/);
  await expect(page.getByText(LAST_LOGIN_TEXT.otherAccount("line"))).toBeVisible();

  for (const checkbox of await page.getByRole("checkbox").all()) await checkbox.check();
  await page.getByRole("button", { name: "同意して次へ" }).click();
  await expect(page).toHaveURL(/\/onboarding\/area$/);
  expect((await lastLoginCookie(page))?.value).toBe("email");

  await page.goto("/login");
  await expect(page.getByText(LAST_LOGIN_TEXT.notice("email"))).toBeVisible();
});
