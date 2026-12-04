import { expect, test } from "@playwright/test";
import { ALL_AGREEMENTS, ALREADY_REGISTERED_TEXT, PATHS, TERMS_VERSION } from "@sakini/shared";
import { loginWithEmail } from "./helpers";

/**
 * 同じメールの受信箱での二重登録（設計判断 185）：「+」から後ろだけが違うメールアドレスで後からログインした人は、
 * 「すでに登録されています」の画面だけになり、同意から先へ進めない。前のアカウントは、そのまま使える
 */
test("同じ受信箱の別名で後からログインした人は「すでに登録されています」になり、前のアカウントはそのまま使える", async ({
  page,
  browser,
}) => {
  const stamp = `${Date.now()}-${Math.floor(Math.random() * 1e6)}`;
  const original = `e2e-inbox-${stamp}@example.com`;
  const alias = `e2e-inbox-${stamp}+again@example.com`;

  // 前のアカウント：先にログインする
  await loginWithEmail(page, original);
  await page.waitForURL((url) => url.pathname === PATHS.consent);

  // 同じ受信箱の別名で、別のブラウザから後からログインする
  const aliasContext = await browser.newContext();
  const aliasPage = await aliasContext.newPage();
  await loginWithEmail(aliasPage, alias);
  await aliasPage.waitForURL((url) => url.pathname === PATHS.alreadyRegistered);
  await expect(
    aliasPage.getByRole("heading", { name: ALREADY_REGISTERED_TEXT.title }),
  ).toBeVisible();
  await expect(aliasPage.getByText(ALREADY_REGISTERED_TEXT.body)).toBeVisible();
  // 前のアカウントのメールアドレスは出さない
  await expect(aliasPage.getByText(original)).toHaveCount(0);

  // 手続きの画面と設定を直に開いても、案内の画面へ戻る
  for (const path of [PATHS.consent, PATHS.settings, PATHS.onboarding]) {
    await aliasPage.goto(path);
    await aliasPage.waitForURL((url) => url.pathname === PATHS.alreadyRegistered);
  }

  // 同意の API でも止める（画面を通さずに送っても進めない）
  const consent = await aliasPage.request.post("/api/consent", {
    data: { termsVersion: TERMS_VERSION, agreements: ALL_AGREEMENTS },
  });
  expect(consent.status()).toBe(403);

  // ログアウトして、前のアカウントでログインし直してもらう
  await aliasPage.getByRole("button", { name: ALREADY_REGISTERED_TEXT.signOut }).click();
  await aliasPage.waitForURL((url) => url.pathname === PATHS.login);
  await aliasContext.close();

  // 前のアカウントは止めない（案内の画面は開けず、同意へ戻る）
  await page.goto(PATHS.alreadyRegistered);
  await page.waitForURL((url) => url.pathname === PATHS.consent);
});
