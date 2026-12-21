import { expect, test } from "@playwright/test";

/**
 * 書体の読みすぎを見張る（設計判断 235）。日本語の書体は約120個に分かれていて、画面で使う文字の分だけを読む。
 * 先読みを止め忘れると、使わない文字の分まで全画面で約200個・約3MBを読み込む
 */
for (const path of ["/", "/login", "/pricing"]) {
  test(`${path} は、書体を使う文字の分だけ読み込む`, async ({ page }) => {
    await page.goto(path, { waitUntil: "networkidle" });
    // 先読みするのは、ロゴと大きな数字に使う欧文の書体だけ
    expect(await page.locator('link[rel="preload"][as="font"]').count()).toBeLessThanOrEqual(4);

    const loaded = await page.evaluate(async () => {
      await document.fonts.ready;
      return performance
        .getEntriesByType("resource")
        .filter((entry) => /\.woff2?$/.test(entry.name)).length;
    });
    expect(loaded).toBeGreaterThan(0);
    expect(loaded).toBeLessThanOrEqual(90);
  });
}
