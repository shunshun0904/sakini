import { MINOR_PROHIBITED_NOTICE } from "@sakini/shared";
import { expect, test } from "@playwright/test";

/**
 * 検索への掲載（設計判断 120）。E2E は NEXT_PUBLIC_SITE_INDEXING なしでビルドするので、掲載を始める前の形を確かめる。
 * 始めたときの形（index・サイトマップの中身）は、単体テスト（src/lib/indexing.test.ts）で確かめる
 */
test.describe("検索への掲載（始める前）", () => {
  test("robots.txt は API だけを止め、サイトマップの場所はまだ書かない", async ({ request }) => {
    const response = await request.get("/robots.txt");
    expect(response.status()).toBe(200);
    const body = await response.text();
    expect(body).toContain("Allow: /");
    expect(body).toContain("Disallow: /api/");
    expect(body).not.toContain("Sitemap:");
  });

  test("サイトマップは空", async ({ request }) => {
    const response = await request.get("/sitemap.xml");
    expect(response.status()).toBe(200);
    const body = await response.text();
    expect(body).toContain("<urlset");
    expect(body).not.toContain("<url>");
  });

  test("公開のページも noindex で、正規の URL は問い合わせのない URL", async ({ page }) => {
    await page.goto("/pricing?utm_source=test");
    await expect(page.locator('meta[name="robots"]')).toHaveAttribute(
      "content",
      "noindex, nofollow",
    );
    await expect(page.locator('link[rel="canonical"]')).toHaveAttribute("href", /\/pricing$/);

    await page.goto("/terms?view=app");
    await expect(page.locator('link[rel="canonical"]')).toHaveAttribute("href", /\/terms$/);
  });

  test("ログインの画面は noindex で、正規の URL を持たない", async ({ page }) => {
    await page.goto("/login");
    await expect(page.locator('meta[name="robots"]')).toHaveAttribute(
      "content",
      "noindex, nofollow",
    );
    await expect(page.locator('link[rel="canonical"]')).toHaveCount(0);
  });
});

test.describe("リンクを貼ったときの紹介（設計判断 246）", () => {
  for (const [path, title, image] of [
    ["/", "Sakini — 次世代マッチングアプリ", "/share/top.jpg"],
    ["/pricing", "料金プラン | Sakini", "/share/top.jpg"],
    ["/try", "あなたのAIの話し方を試す | Sakini", "/share/try.jpg"],
    ["/invite/ABCD2345", "友だちからの招待 | Sakini", "/share/invite.jpg"],
  ] as const) {
    test(`${path} に題・説明・大きな絵が付き、絵を開ける`, async ({ page, request }) => {
      await page.goto(path);
      const og = (name: string) => page.locator(`meta[property="og:${name}"]`);
      await expect(og("title")).toHaveAttribute("content", title);
      await expect(og("description")).toHaveAttribute("content", /.+/);
      if (path !== "/pricing") {
        // 宣伝に当たるので、18歳未満は利用できないことを書く
        await expect(og("description")).toHaveAttribute(
          "content",
          new RegExp(MINOR_PROHIBITED_NOTICE),
        );
      }
      await expect(page.locator('meta[name="twitter:card"]')).toHaveAttribute(
        "content",
        "summary_large_image",
      );
      const url = await og("image").getAttribute("content");
      expect(url).toMatch(new RegExp(`^https?://.+${image}$`));
      const response = await request.get(new URL(url ?? "").pathname);
      expect(response.headers()["content-type"]).toBe("image/jpeg");
      expect((await response.body()).length).toBeLessThan(200_000);
    });
  }
});

test("トップのよくある質問は、押すと答えが開く（設計判断 247）", async ({ page }) => {
  await page.goto("/");
  const question = page.getByText("AIどうしの会話は、だれが読めますか？");
  const answer = page.getByText("あなたとお相手の2人だけです。");
  await expect(answer).toBeHidden();
  await question.click();
  await expect(answer).toBeVisible();
});
