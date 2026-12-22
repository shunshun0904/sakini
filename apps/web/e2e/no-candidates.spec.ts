import { NO_CANDIDATES_TEXT } from "@sakini/shared";
import { expect, test } from "@playwright/test";
import { adminClient, completeMember, findUserId, loginWithEmail, uniqueEmail } from "./helpers";

/** 条件に合う方と全員組み終えた人への案内（設計判断 245） */
let createdId: string | null = null;

test.afterEach(async () => {
  if (!createdId) return;
  const admin = adminClient();
  await admin.from("discover_lists").delete().eq("user_id", createdId);
  // 後の日次バッチ（matching.spec.ts）の候補に混ざらないよう、一時停止にする
  await admin
    .from("profiles")
    .update({ status: "paused" })
    .eq("user_id", createdId)
    .eq("status", "active");
  createdId = null;
});

test("条件に合う方がもういなければ、理由と、条件を広げる設問への行き先を出す", async ({ page }) => {
  const admin = adminClient();
  const email = uniqueEmail("no-candidates");
  await loginWithEmail(page, email);
  const me = await findUserId(email);
  createdId = me;
  await completeMember(me, "あん", "female");
  const { error: answerError } = await admin.from("questionnaire_answers").upsert([
    { user_id: me, question_id: "partner_age_range", answer: { min: 28, max: 35 } },
    { user_id: me, question_id: "partner_smoking", answer: "non_smoker_only" },
  ]);
  if (answerError) throw answerError;
  // 毎晩のバッチが作る、さがすの一覧の候補（空＝もういない）
  const { error } = await admin.from("discover_lists").insert({
    user_id: me,
    candidate_ids: [],
    computed_on: new Date().toISOString().slice(0, 10),
    updated_at: new Date(Date.now() + 1000).toISOString(),
  });
  if (error) throw error;

  await page.goto("/home");
  await expect(page.getByRole("heading", { name: NO_CANDIDATES_TEXT.headline })).toBeVisible();
  await expect(page.getByRole("heading", { name: NO_CANDIDATES_TEXT.title(0) })).toBeVisible();
  await expect(page.getByRole("link", { name: "お相手のたばこの条件を見直す" })).toBeVisible();
  await page.getByRole("link", { name: "お相手の年齢を広げる" }).click();
  await expect(page).toHaveURL(/step=partner_age_range/);
  await expect(page.getByText("お相手の年齢").first()).toBeVisible();
});
