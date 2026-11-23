import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { expect, test, type Page } from "@playwright/test";
import { TERMS_VERSION } from "@sakini/shared";
import { adminClient, findUserId, loginWithEmail, uniqueEmail } from "./helpers";

/**
 * 友だち紹介：マイページの招待コード → 招待リンク → 同意の画面に招待コード → 年齢確認で成立 → 両方に特典。
 * 年齢確認までの画面の手続きは onboarding.spec.ts で確かめているので、成立のところは DB に直接記録する。
 */

const PHOTO_FIXTURE = fileURLToPath(new URL("./fixtures/sample-photo.jpg", import.meta.url));

/** SCREENSHOTS_DIR を付けて実行したときだけ、画面を撮る */
async function snap(page: Page, name: string): Promise<void> {
  const dir = process.env.SCREENSHOTS_DIR;
  if (dir) await page.screenshot({ path: `${dir}/${name}.png`, fullPage: true });
}

/** 利用中の会員にする（年齢確認・質問票・あなたのAIまで済んだ状態。女性は承認済みの顔写真も） */
async function completeMember(id: string, name: string, gender: "female" | "male"): Promise<void> {
  const admin = adminClient();
  const now = new Date().toISOString();
  const seeking = gender === "female" ? "male" : "female";
  if (gender === "female") {
    const path = `${id}/face.jpg`;
    const { error: uploadError } = await admin.storage
      .from("photos")
      .upload(path, readFileSync(PHOTO_FIXTURE), { contentType: "image/jpeg", upsert: true });
    if (uploadError) throw uploadError;
    const { error: photoError } = await admin
      .from("photos")
      .insert({ user_id: id, storage_path: path, review_status: "approved" });
    if (photoError) throw photoError;
  }
  const { error } = await admin
    .from("profiles")
    .update({
      display_name: name,
      gender,
      seeking_gender: seeking,
      birth_date: "1993-03-03",
      prefecture: "13",
      status: "active",
      consented_at: now,
      terms_version: TERMS_VERSION,
      questionnaire_completed_at: now,
      age_verified_at: now,
    })
    .eq("user_id", id);
  if (error) throw error;
  const { error: personaError } = await admin.rpc("create_persona_version", {
    p_user_id: id,
    p_persona_text: `${name}さんの代わりに話すAIです。`,
    p_hard_constraints: { gender, seeking_gender: seeking, prefectures: ["13"] },
    p_style: { tone: "polite", interests: ["travel"] },
    p_generator_name: "template",
    p_generator_version: "0.1.0",
  });
  if (personaError) throw personaError;
}

test("招待リンクから登録すると、年齢確認が済んだときに紹介した人と招待された人の両方に特典がある", async ({
  page,
  browser,
}) => {
  // 紹介する人（女性・利用中）
  const inviterEmail = uniqueEmail("e2e-ref");
  const { data: created, error } = await adminClient().auth.admin.createUser({
    email: inviterEmail,
    email_confirm: true,
  });
  if (error) throw error;
  await completeMember(created.user.id, "みお", "female");

  // 1. 紹介する人：マイページの「友だちを招待」で招待コードを確かめる
  await loginWithEmail(page, inviterEmail);
  await page.goto("/mypage");
  const card = page.getByRole("region", { name: "友だちを招待" });
  await expect(card.getByText("30日間、AIの会話が1回増える")).toBeVisible();
  const code = (await card.getByText(/^[A-HJ-NP-Z2-9]{8}$/).textContent())?.trim() ?? "";
  expect(code).toMatch(/^[A-HJ-NP-Z2-9]{8}$/);

  // 2. 招待された人：別のブラウザで招待リンクを開き、登録する
  const inviteeContext = await browser.newContext();
  const invitee = await inviteeContext.newPage();
  await invitee.goto(`/invite/${code}`);
  await expect(invitee.getByRole("heading", { name: /招待されました/ })).toBeVisible();
  await expect(invitee.getByText(/有料会員が1か月無料/)).toBeVisible();
  await snap(invitee, "ref-01-invite");
  const inviteeEmail = uniqueEmail("e2e-ref");
  await loginWithEmail(invitee, inviteeEmail);

  // 同意の画面：招待リンクのコードが入っている
  await expect(invitee).toHaveURL(/\/onboarding\/consent$/);
  await expect(invitee.getByLabel("招待コード（お持ちの方）")).toHaveValue(code);
  await snap(invitee, "ref-02-consent");
  for (const checkbox of await invitee.getByRole("checkbox").all()) await checkbox.check();
  await invitee.getByRole("button", { name: "同意して次へ" }).click();
  await expect(invitee).toHaveURL(/\/onboarding\/area$/);

  const inviteeId = await findUserId(inviteeEmail);
  const admin = adminClient();
  const { data: pending } = await admin
    .from("referrals")
    .select("status, inviter_id")
    .eq("invitee_id", inviteeId)
    .single();
  expect(pending).toEqual({ status: "pending", inviter_id: created.user.id });

  // 3. 招待された人（男性）の年齢確認が済むと、紹介が成立する
  await completeMember(inviteeId, "けい", "male");
  const { data: rewards } = await admin
    .from("referral_rewards")
    .select("user_id, kind, status")
    .eq("invitee_id", inviteeId)
    .order("role");
  expect(rewards).toEqual([
    { user_id: inviteeId, kind: "free_month", status: "pending" },
    { user_id: created.user.id, kind: "ai_bonus", status: "applied" },
  ]);

  // 4. 紹介した人のマイページ：登録した友だちが1人、AIの会話が1回多い期間
  await page.reload();
  await expect(card.getByText("1人", { exact: true })).toBeVisible();
  await expect(card.getByText("AIの会話が1回多い")).toBeVisible();
  if (process.env.SCREENSHOTS_DIR) {
    await card.screenshot({ path: `${process.env.SCREENSHOTS_DIR}/ref-03-inviter-card.png` });
  }

  // 5. 招待された人のマイページ：1か月無料が1か月分（有料会員の申し込みで使われる）
  await invitee.goto("/mypage");
  const inviteeCard = invitee.getByRole("region", { name: "友だちを招待" });
  await expect(inviteeCard.getByText("1か月分", { exact: true })).toBeVisible();
  await expect(inviteeCard.getByText("有料会員の申し込みで使われます")).toBeVisible();

  // 6. 使えない招待リンク
  await invitee.goto("/invite/ZZZZZZZZ");
  await expect(invitee.getByRole("heading", { name: "この招待リンクは使えません" })).toBeVisible();

  // 後片付け：日次バッチに混ざらないよう一時停止にする
  await admin
    .from("profiles")
    .update({ status: "paused" })
    .in("user_id", [created.user.id, inviteeId]);
  await inviteeContext.close();
});

test("同意の画面で、使えない招待コードは入力の誤りとして知らせる", async ({ page }) => {
  await loginWithEmail(page, uniqueEmail("e2e-ref"));
  await expect(page).toHaveURL(/\/onboarding\/consent$/);
  for (const checkbox of await page.getByRole("checkbox").all()) await checkbox.check();
  await page.getByLabel("招待コード（お持ちの方）").fill("ZZZZZZZZ");
  await page.getByRole("button", { name: "同意して次へ" }).click();
  await expect(page.getByText("この招待コードは使えません。", { exact: false })).toBeVisible();
  await expect(page).toHaveURL(/\/onboarding\/consent$/);

  // 空欄にすれば、招待なしで進める
  await page.getByLabel("招待コード（お持ちの方）").fill("");
  await page.getByRole("button", { name: "同意して次へ" }).click();
  await expect(page).toHaveURL(/\/onboarding\/area$/);
});
