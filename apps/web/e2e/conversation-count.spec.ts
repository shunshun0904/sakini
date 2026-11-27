import { expect, test } from "@playwright/test";
import { CONVERSATION_COUNT_TEXT } from "@sakini/shared";
import { adminClient, completeMember, findUserId, loginWithEmail, uniqueEmail } from "./helpers";

/**
 * ホームの「AIが話したお相手」（設計書の画面一覧。設計判断 126）：これまでにあなたのAIが話し終えたお相手の人数を出す。
 * さがすで選ばれて話した会話は、AIマッチングになるまで数えない（選ばれたことを知らせない。設計判断 122）。
 * 細かい数え方は DB のテスト（conversation_count）で確かめる
 */

const createdIds: string[] = [];

test.afterEach(async () => {
  if (createdIds.length === 0) return;
  const ids = createdIds.splice(0);
  const admin = adminClient();
  await admin.from("picks").delete().in("target_id", ids);
  await admin.from("agent_sessions").delete().in("user_b", ids);
  // 後の日次バッチ（matching.spec.ts）の候補に混ざらないよう、一時停止にする
  await admin
    .from("profiles")
    .update({ status: "paused" })
    .in("user_id", ids)
    .eq("status", "active");
});

test("ホームに、これまでにAIが話したお相手の人数を出す（選ばれて話しただけの会話は数えない）", async ({
  page,
}) => {
  const email = uniqueEmail("talked");
  await loginWithEmail(page, email);
  const me = await findUserId(email);
  createdIds.push(me);
  await completeMember(me, "すず", "female");
  const admin = adminClient();

  // まだ話していなければ出さない
  await page.goto("/home");
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await expect(page.getByText(CONVERSATION_COUNT_TEXT.note, { exact: false })).toHaveCount(0);

  // 毎晩の会話（話し終えた）2人と、さがすで選ばれて話した（AIマッチングにならなかった）1人
  const partners: string[] = [];
  for (let i = 0; i < 3; i++) {
    const { data: user, error } = await admin.auth.admin.createUser({
      email: uniqueEmail(`talked-m${i}`),
      email_confirm: true,
    });
    if (error) throw error;
    createdIds.push(user.user.id);
    await completeMember(user.user.id, `はな${i}`, "male");
    partners.push(user.user.id);
  }
  const { data: sessions, error: sessionError } = await admin
    .from("agent_sessions")
    .insert(
      partners.map((partner) => ({
        user_a: partner,
        user_b: me,
        engine_name: "mock",
        engine_version: "0.1.0",
        status: "done" as const,
        run_date: new Date().toISOString().slice(0, 10),
      })),
    )
    .select("id, user_a");
  if (sessionError) throw sessionError;
  const picked = sessions.find((s) => s.user_a === partners[2]);
  const { error: pickError } = await admin.from("picks").insert({
    picker_id: partners[2],
    target_id: me,
    status: "scheduled",
    session_id: picked!.id,
  });
  if (pickError) throw pickError;

  await page.reload();
  await expect(
    page.getByText(`${CONVERSATION_COUNT_TEXT.note}：${CONVERSATION_COUNT_TEXT.value(2)}`),
  ).toBeVisible();
});
