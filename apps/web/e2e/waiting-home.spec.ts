import { expect, test } from "@playwright/test";
import { DAILY_QUESTION_TEXT, dailyQuestion, isDailyQuestion } from "@sakini/shared";
import { adminClient, completeMember, findUserId, loginWithEmail, uniqueEmail } from "./helpers";

/**
 * お相手を待つ日のホーム（設計判断 241）：あなたのAIのひとことと、今日の1問。
 * 答えはその日は1問だけ。軽い質問の答えは、あなたのAIの画面で見て消せる
 */
let createdId: string | null = null;

test.afterEach(async () => {
  if (!createdId) return;
  // 後の日次バッチ（matching.spec.ts）の候補に混ざらないよう、一時停止にする
  await adminClient()
    .from("profiles")
    .update({ status: "paused" })
    .eq("user_id", createdId)
    .eq("status", "active");
  createdId = null;
});

test("待つ日のホームで、AIのひとことと今日の1問を出し、答えは本人が見て消せる", async ({
  page,
}) => {
  const email = uniqueEmail("waiting");
  await loginWithEmail(page, email);
  const me = await findUserId(email);
  createdId = me;
  await completeMember(me, "すず", "female");
  const admin = adminClient();

  // 登録の日に任意の質問へ答えていると今日の1問は出ないので、まっさらにする
  await admin.from("questionnaire_answers").delete().eq("user_id", me);
  // 日替わりで任意の質問（文章など）が出る日もあるので、軽い質問が出るまで任意の質問を答え済みにする
  const yesterday = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
  const rows: { question_id: string; answer: string; updated_at: string }[] = [];
  let today = dailyQuestion(rows, me);
  while (today.kind === "ask" && !isDailyQuestion(today.question.id)) {
    rows.push({ question_id: today.question.id, answer: "ok", updated_at: yesterday });
    today = dailyQuestion(rows, me);
  }
  if (today.kind !== "ask" || today.question.type !== "single") throw new Error("質問がない");
  if (rows.length > 0) {
    const { error } = await admin
      .from("questionnaire_answers")
      .insert(rows.map((r) => ({ ...r, user_id: me })));
    if (error) throw error;
  }
  const { question } = today;
  const option = question.options[0];
  if (!option) throw new Error("選択肢がない");

  await page.goto("/home");
  await expect(page.getByText("あなたのAIのひとこと：", { exact: false })).toBeAttached();
  const card = page.locator("section", {
    has: page.getByRole("heading", { name: DAILY_QUESTION_TEXT.title }),
  });
  await expect(card.getByRole("group", { name: question.label })).toBeVisible();
  await expect(card).toContainText(DAILY_QUESTION_TEXT.visibleNote);

  // 選ばずに押したら案内する
  await card.getByRole("button", { name: DAILY_QUESTION_TEXT.submit }).click();
  await expect(card.getByRole("alert")).toHaveText(DAILY_QUESTION_TEXT.empty);

  await card.getByText(option.label, { exact: true }).click();
  await card.getByRole("button", { name: DAILY_QUESTION_TEXT.submit }).click();
  await expect(card.getByRole("status")).toContainText(DAILY_QUESTION_TEXT.answered);
  const { data: saved } = await admin
    .from("questionnaire_answers")
    .select("answer")
    .eq("user_id", me)
    .eq("question_id", question.id)
    .single();
  expect(saved?.answer).toBe(option.value);

  // 開き直しても、今日はもう聞かない
  await page.reload();
  await expect(card.getByRole("status")).toContainText(DAILY_QUESTION_TEXT.tomorrow);

  // あなたのAIの画面で、答えを見て消せる
  await card.getByRole("link", { name: DAILY_QUESTION_TEXT.toAnswers }).click();
  const list = page.getByRole("region", { name: DAILY_QUESTION_TEXT.listTitle });
  await expect(list).toContainText(option.label);
  await list.getByRole("button", { name: `「${question.label}」の答えを消す` }).click();
  await expect(list).toHaveCount(0);
  const { count } = await admin
    .from("questionnaire_answers")
    .select("*", { count: "exact", head: true })
    .eq("user_id", me)
    .eq("question_id", question.id);
  expect(count).toBe(0);
});
