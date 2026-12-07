import { expect, test } from "@playwright/test";
import { HOW_IT_WORKS_IMAGE_SIZE, HOW_IT_WORKS_STEPS, HOW_IT_WORKS_TEXT } from "@sakini/shared";

/**
 * 料金プランのページ（ログインしていなくても見られる）。
 * ログインしているときの「あなたのプラン」は matching.spec.ts で、無料会員の男性と女性について確かめている。
 */
test("トップでマッチングまでの流れを絵で見て、料金プランを開くと二段階のマッチングと料金が分かる", async ({
  page,
}) => {
  await page.goto("/");
  // マッチングまでの流れ（設計判断 221）：登録の3段のあとに AIマッチング・本マッチング。5枚の絵はどれも読み込める
  const how = page.getByRole("region", { name: HOW_IT_WORKS_TEXT.title });
  await expect(how.getByRole("heading", { level: 2, name: HOW_IT_WORKS_TEXT.title })).toBeVisible();
  await expect(how.getByText("STEP 4　AIマッチング")).toBeVisible();
  await expect(how.getByText("STEP 5　本マッチング")).toBeVisible();
  await expect(how.getByRole("img")).toHaveCount(HOW_IT_WORKS_STEPS.length);
  for (const step of HOW_IT_WORKS_STEPS) {
    await expect(how.getByRole("heading", { level: 3, name: step.title })).toBeVisible();
    // 絵は画面に近づいてから読み込むので、そこまでスクロールして確かめる
    const image = how.getByRole("img", { name: step.alt });
    await image.scrollIntoViewIfNeeded();
    await expect
      .poll(() => image.evaluate((img: HTMLImageElement) => img.naturalWidth))
      .toBe(HOW_IT_WORKS_IMAGE_SIZE.width);
  }
  await page.getByRole("link", { name: "料金プランを見る" }).click();
  await expect(page).toHaveURL(/\/pricing$/);
  await expect(page.getByRole("heading", { level: 1, name: "料金プラン" })).toBeVisible();

  // 二段階の流れ：AIマッチング → 本マッチング → メッセージ
  for (const name of ["AIマッチング", "本マッチング", "メッセージ"]) {
    await expect(page.getByRole("heading", { level: 3, name, exact: true })).toBeVisible();
  }

  // 比較の表：マッチングは全員が使え、メッセージを読む・送るのは女性と有料会員だけ
  const table = page.getByRole("table");
  const cells = (label: string) => table.locator("tr", { hasText: label }).getByRole("cell");
  await expect(cells("いいね・本マッチング")).toHaveText([/使える/, /使える/, /使える/]);
  await expect(cells("メッセージを読む・送る")).toHaveText([/使える/, /使えない/, /使える/]);
  // 写真は男女とも任意なので、比較の表には出さない
  await expect(table.locator("tr", { hasText: "顔写真" })).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "写真とプロフィール" })).toBeVisible();
  await expect(cells("料金")).toHaveText(["無料", "無料", /月額\s*2,980円\s*（税込）/]);
  await expect(page.getByText("月額 2,980円（税込）")).toBeVisible();
  // 3・6・12か月のプラン（設計判断 131）：期間の分をまとめて払うと、1か月あたりが安くなる
  const membership = page.getByRole("region", { name: /有料会員について/ });
  for (const price of [
    "3か月 8,040円（税込・1か月あたり 2,680円）",
    "6か月 14,280円（税込・1か月あたり 2,380円）",
    "12か月 23,760円（税込・1か月あたり 1,980円）",
  ]) {
    await expect(membership.getByText(price)).toBeVisible();
  }
  await expect(membership.getByText(/同じ期間で自動で更新します/)).toBeVisible();
  await expect(membership.getByText(/事務手数料 1,000円/)).toBeVisible();

  // よくある質問は開いて読める
  await page.getByText("有料会員にならないと、マッチングできませんか？").click();
  await expect(page.getByText(/AIマッチングも本マッチングも、どなたも無料です/)).toBeVisible();

  // ログインしていなければ、自分のプランは出さず、登録へ案内する。フッターからも開ける
  await expect(page.getByRole("region", { name: /あなたのプラン/ })).toHaveCount(0);
  await expect(page.getByRole("link", { name: "無料で登録する" })).toBeVisible();
  await expect(
    page.getByRole("contentinfo").getByRole("link", { name: "料金プラン", exact: true }),
  ).toBeVisible();
});
