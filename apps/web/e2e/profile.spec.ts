import { readFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import { adminClient, completeMember, loginWithEmail, uniqueEmail } from "./helpers";

/** SCREENSHOTS_DIR を付けて実行したときだけ、画面を撮る */
async function snap(page: Page, name: string): Promise<void> {
  const dir = process.env.SCREENSHOTS_DIR;
  if (dir) await page.screenshot({ path: `${dir}/${name}.png`, fullPage: true });
}

/**
 * プロフィールの充実度：写真と入力を勧める（男女とも写真は任意）。
 * ホームで次にやることを1つ勧め、マイページですべての項目と入力し直す場所を見せる。
 */
test("プロフィールの充実度：ホームで次にやることを勧め、すべて済むと案内が消える", async ({
  page,
}) => {
  const email = uniqueEmail("e2e-profile");
  const { data: created, error } = await adminClient().auth.admin.createUser({
    email,
    email_confirm: true,
  });
  if (error) throw error;
  const userId = created.user.id;
  await completeMember(userId, "そうた", "male");

  // 1. ホーム：写真も任意の回答もないので0%。次は写真を勧め、なぜ効くのかを書く
  await loginWithEmail(page, email);
  await page.goto("/home");
  const nudge = page.getByRole("region", { name: "プロフィールの充実度" });
  await expect(nudge.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "0");
  await expect(nudge.getByText("写真を1枚以上", { exact: true })).toBeVisible();
  await expect(nudge.getByText(/写真とプロフィールを見て「いいね」を決めます/)).toBeVisible();
  await snap(page, "profile-01-home");

  // 2. マイページ：6つの項目と、入力し直す場所（質問票の編集のその設問）
  await page.goto("/mypage");
  const card = page.getByRole("region", { name: "プロフィールの充実度" });
  await expect(card.getByRole("listitem")).toHaveCount(6);
  await snap(page, "profile-02-mypage");
  await card.getByRole("link", { name: "趣味を3つ以上を入力する" }).click();
  await expect(page).toHaveURL(/\/onboarding\/profile\?step=interests$/);
  await expect(page.getByRole("heading", { name: "基本情報" })).toBeVisible();
  await expect(
    page.getByText(/3つ以上あると、お相手と共通の話題が見つかりやすくなります/),
  ).toBeVisible();

  // 3. 写真が承認され、任意の回答もそろうと100%になり、ホームの案内は出なくなる
  const admin = adminClient();
  for (const n of [1, 2, 3]) {
    const path = `${userId}/p${n}.jpg`;
    const { error: uploadError } = await admin.storage
      .from("photos")
      .upload(path, readFileSync("e2e/fixtures/sample-photo.jpg"), {
        contentType: "image/jpeg",
        upsert: true,
      });
    if (uploadError) throw uploadError;
    const { error: photoError } = await admin
      .from("photos")
      .insert({ user_id: userId, storage_path: path, review_status: "approved", sort_order: n });
    if (photoError) throw photoError;
  }
  const { error: answerError } = await admin.from("questionnaire_answers").upsert([
    {
      user_id: userId,
      question_id: "self_intro",
      answer: "都内で働いています。".repeat(12),
    },
    { user_id: userId, question_id: "interests", answer: ["travel", "movies", "music"] },
    { user_id: userId, question_id: "values_note", answer: "家族や友人との時間を大切にしています" },
    { user_id: userId, question_id: "favorite_topics", answer: ["travel", "food"] },
  ]);
  if (answerError) throw answerError;

  await page.goto("/mypage");
  await expect(card.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "100");
  await expect(card.getByText(/プロフィールが充実しています/)).toBeVisible();
  await page.goto("/home");
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await expect(page.getByRole("region", { name: "プロフィールの充実度" })).toHaveCount(0);
});
