import { expect, test } from "@playwright/test";

/**
 * Google Play への入手の案内（設計判断 127）：Google Play でアプリを公開し、NEXT_PUBLIC_GOOGLE_PLAY_PACKAGE を
 * 入れたときだけ、トップと公開ページのフッターに出す。テストのビルドでは入れていないので、どこにも出ないことを確かめる
 * （公開前に出すと、開いても見つからないため）。リンクの作り方と utm の引き継ぎは、単体テスト（app-download.test.ts）で確かめる
 */

test("アプリを公開して設定を入れるまでは、トップにもフッターにも Google Play への案内を出さない", async ({
  page,
}) => {
  for (const path of ["/", "/pricing", "/safety"]) {
    await page.goto(`${path}?utm_source=google&utm_campaign=spring`);
    await expect(page.getByRole("contentinfo")).toBeVisible();
    await expect(page.getByRole("link", { name: /Google Play/ })).toHaveCount(0);
    await expect(page.getByText("Google Play は Google LLC の商標です。")).toHaveCount(0);
  }
});
