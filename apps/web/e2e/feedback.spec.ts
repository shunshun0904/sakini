import { expect, test } from "@playwright/test";
import {
  adminClient,
  completeMember,
  loginAsOperator,
  loginWithEmail,
  uniqueEmail,
} from "./helpers";

/**
 * β版の声（設計判断 94）：ホームから送るご意見、問い合わせの「ご意見・ご要望」、本マッチングのあとの一言を、
 * 運営の「利用者の声」で読める。退会の理由は onboarding.spec.ts の退会で確かめる
 */

/** このテストで作った利用者。後の日次バッチ（matching.spec.ts）の候補に混ざらないよう、終わったら一時停止にする */
const createdIds: string[] = [];

test.afterEach(async () => {
  if (createdIds.length === 0) return;
  await adminClient()
    .from("profiles")
    .update({ status: "paused" })
    .in("user_id", createdIds.splice(0))
    .eq("status", "active");
});

test("ご意見・問い合わせのご意見・本マッチングのあとの一言を送ると、運営の「利用者の声」で読める", async ({
  page,
  browser,
}) => {
  test.setTimeout(120_000);
  const admin = adminClient();
  const stamp = Date.now();
  const email = uniqueEmail("e2e-feedback");
  const { data: created, error } = await admin.auth.admin.createUser({
    email,
    email_confirm: true,
  });
  if (error) throw error;
  const me = created.user.id;
  createdIds.push(me);
  await completeMember(me, "ひなた", "female");
  const { data: other, error: otherError } = await admin.auth.admin.createUser({
    email: uniqueEmail("e2e-feedback-partner"),
    email_confirm: true,
  });
  if (otherError) throw otherError;
  createdIds.push(other.user.id);
  await completeMember(other.user.id, "はると", "male");

  // 本マッチングを用意する（AIマッチングと双方の「いいね」は matching.spec.ts で確かめている）
  const { data: session, error: sessionError } = await admin
    .from("agent_sessions")
    .insert({
      user_a: me,
      user_b: other.user.id,
      engine_name: "mock",
      engine_version: "e2e",
      status: "done",
    })
    .select("id")
    .single();
  if (sessionError) throw sessionError;
  const { data: match, error: matchError } = await admin
    .from("matches")
    .insert({ user_a: me, user_b: other.user.id, session_id: session.id })
    .select("id")
    .single();
  if (matchError) throw matchError;

  await loginWithEmail(page, email);

  // 1. ホームから、ご意見を送る
  await page.goto("/home");
  await page.getByRole("link", { name: /ご意見を送る/ }).click();
  await expect(page).toHaveURL(/\/feedback$/);
  await page.getByLabel("ご意見の種類").selectOption({ label: "ほしい機能" });
  const opinion = `週末の夜にも会話してほしい（${stamp}）`;
  await page.getByLabel("内容").fill(opinion);
  await page.getByRole("button", { name: "送信する" }).click();
  await expect(page.getByText("送信しました")).toBeVisible();

  // 2. 問い合わせの「ご意見・ご要望」も残る（運営にはメールでも届く）
  await page.goto("/contact");
  await page.getByLabel("お問い合わせの種類").selectOption({ label: "ご意見・ご要望" });
  const contactOpinion = `AIどうしの会話をもっと長く読みたいです（${stamp}）`;
  await page.getByLabel("内容").fill(contactOpinion);
  await page.getByRole("button", { name: "送信する" }).click();
  await expect(page.getByText("送信しました")).toBeVisible();

  // 3. 本マッチングのやり取りの画面で、一言に答える。答えたら次からは聞かない
  await page.goto(`/messages/${match.id}`);
  await expect(page.getByText("ひとことアンケート")).toBeVisible();
  await page.getByRole("radio", { name: "とても役立った" }).click();
  const comment = `話題が分かって話しやすかった（${stamp}）`;
  await page.getByLabel("よければ、ひとこと（任意）").fill(comment);
  await page.getByRole("button", { name: "送る" }).click();
  await expect(page.getByText("ありがとうございました")).toBeVisible();
  await page.reload();
  await expect(page.getByText("ひとことアンケート")).toHaveCount(0);

  const { data: rows } = await admin
    .from("feedback")
    .select("source, category, rating, body, match_id")
    .eq("user_id", me)
    .order("created_at");
  expect(rows).toEqual([
    { source: "home", category: "feature", rating: null, body: opinion, match_id: null },
    { source: "contact", category: null, rating: null, body: contactOpinion, match_id: null },
    { source: "after_match", category: null, rating: 5, body: comment, match_id: match.id },
  ]);

  // 4. 運営の「利用者の声」で読める（誰のものかは出さない）
  const operatorContext = await browser.newContext();
  const operator = await operatorContext.newPage();
  await loginAsOperator(operator);
  await operator.goto("/admin/feedback");
  await expect(operator.getByRole("heading", { level: 1, name: "利用者の声" })).toBeVisible();
  await expect(operator.getByText(opinion)).toBeVisible();
  await expect(operator.getByText(contactOpinion)).toBeVisible();
  await expect(operator.getByText(comment)).toBeVisible();
  await expect(operator.getByText("ひなた")).toHaveCount(0);
  // 退会の手前の画面で選ばれた数も出す（設計判断 125。数え方は withdrawal-choices.spec.ts で確かめる）
  await expect(operator.getByRole("heading", { name: "退会の手前で選ばれたもの" })).toBeVisible();
  await expect(
    operator.getByRole("list", { name: "退会の手前で選ばれた数" }).getByRole("listitem"),
  ).toHaveCount(3);
  await operatorContext.close();
});
