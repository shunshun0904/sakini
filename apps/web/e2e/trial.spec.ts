import { AI_PROMISE_SECTIONS, AI_PROMISE_TEXT, MINOR_PROHIBITED_NOTICE } from "@sakini/shared";
import { expect, test } from "@playwright/test";

test("登録しないで7問に答えると、話し方と会話の見本が出て、シェアの画像を作れる（設計判断 248）", async ({
  page,
}) => {
  // 答えも結果も、サーバーに送らない
  const posted: string[] = [];
  page.on("request", (request) => {
    if (request.method() !== "GET") posted.push(request.url());
  });
  await page.goto("/");
  await page.getByRole("link", { name: "登録しないで、話し方を試す" }).click();
  await expect(page).toHaveURL(/\/try$/);

  await page.getByRole("button", { name: "丁寧語" }).click();
  await page.getByRole("button", { name: "前の質問に戻る" }).click();
  for (const answer of [
    "くだけた口調",
    "ふつう",
    "よく使う",
    "冗談が好き",
    "旅行",
    "外に出かけたい",
    "家族",
  ]) {
    await page.getByRole("button", { name: answer, exact: true }).click();
  }
  await expect(page.getByRole("heading", { name: "フレンドリー・ユーモアタイプ" })).toBeVisible();
  await expect(page.getByText("好きなのは「旅行」！")).toBeVisible();
  await expect(page.getByRole("link", { name: /無料で(事前)?登録する/ })).toHaveAttribute(
    "href",
    "/login",
  );

  await page.getByRole("button", { name: "結果をシェアする" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByAltText("シェアする画像のプレビュー")).toBeVisible();
  await expect(dialog.getByText(MINOR_PROHIBITED_NOTICE)).toBeVisible();
  await expect(dialog.getByText(/\/try$/)).toBeVisible();
  await dialog.getByRole("button", { name: "閉じる" }).click();

  await page.getByRole("button", { name: "もう一度試す" }).click();
  await expect(page.getByText("1 / 7")).toBeVisible();
  expect(posted).toEqual([]);
});

test("トップから「あなたのAIの約束」を、ログインしないで読める（設計判断 250）", async ({
  page,
}) => {
  await page.goto("/");
  await page.getByRole("link", { name: AI_PROMISE_TEXT.link }).click();
  await expect(page.getByRole("heading", { level: 1, name: AI_PROMISE_TEXT.title })).toBeVisible();
  for (const section of AI_PROMISE_SECTIONS) {
    await expect(page.getByRole("heading", { name: section.title, exact: true })).toBeVisible();
  }
});
