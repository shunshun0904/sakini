import { expect, test } from "@playwright/test";
import { PENDING_LIMIT_TEXT } from "@sakini/shared";
import { adminClient, completeMember, findUserId, loginWithEmail, uniqueEmail } from "./helpers";

/**
 * 毎晩のAIの会話の上限（設計判断 124）：ページを開くと最後に開いた日時を記録する（しばらく開いていない人には
 * 毎晩の会話を作らないため）。返事をしていないAIマッチングが上限（5人）に達したら、ホームで案内する。
 * 会話を作らないこと自体は、日次バッチのテスト（apps/worker）と DB のテスト（matching_limits）で確かめる
 */

const createdIds: string[] = [];

test.afterEach(async () => {
  if (createdIds.length === 0) return;
  const ids = createdIds.splice(0);
  const admin = adminClient();
  await admin.from("proposals").delete().in("user_id", ids);
  await admin.from("agent_sessions").delete().in("user_a", ids);
  // 後の日次バッチ（matching.spec.ts）の候補に混ざらないよう、一時停止にする
  await admin
    .from("profiles")
    .update({ status: "paused" })
    .in("user_id", ids)
    .eq("status", "active");
});

test("開くと最後に開いた日時を記録し、返事待ちが上限に達したらホームで案内する", async ({
  page,
}) => {
  const email = uniqueEmail("limits");
  await loginWithEmail(page, email);
  const me = await findUserId(email);
  createdIds.push(me);
  await completeMember(me, "みく", "female");
  const admin = adminClient();

  // 8日前に開いたきりの状態から、ホームを開く
  const { error: oldError } = await admin
    .from("profiles")
    .update({ last_active_at: new Date(Date.now() - 8 * 24 * 60 * 60 * 1000).toISOString() })
    .eq("user_id", me);
  if (oldError) throw oldError;
  await page.goto("/home");
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  const { data: touched } = await admin
    .from("profiles")
    .select("last_active_at")
    .eq("user_id", me)
    .single();
  expect(Date.now() - Date.parse(touched!.last_active_at)).toBeLessThan(60_000);
  await expect(page.getByText(PENDING_LIMIT_TEXT.title)).toHaveCount(0);

  // 返事をしていないAIマッチングを5人分つくる
  const expiresAt = new Date(Date.now() + 2 * 24 * 60 * 60 * 1000).toISOString();
  for (let i = 0; i < 5; i++) {
    const { data: user, error } = await admin.auth.admin.createUser({
      email: uniqueEmail(`limits-m${i}`),
      email_confirm: true,
    });
    if (error) throw error;
    createdIds.push(user.user.id);
    await completeMember(user.user.id, `おとこ${i}`, "male");
    const { data: session, error: sessionError } = await admin
      .from("agent_sessions")
      .insert({
        user_a: user.user.id,
        user_b: me,
        engine_name: "mock",
        engine_version: "0.1.0",
        status: "done",
        run_date: new Date().toISOString().slice(0, 10),
      })
      .select("id")
      .single();
    if (sessionError) throw sessionError;
    const { error: proposalError } = await admin.from("proposals").insert({
      session_id: session.id,
      user_id: me,
      counterpart_id: user.user.id,
      status: "pending",
      expires_at: expiresAt,
    });
    if (proposalError) throw proposalError;
  }

  await page.reload();
  await expect(page.getByText(PENDING_LIMIT_TEXT.title)).toBeVisible();
  await expect(page.getByText(PENDING_LIMIT_TEXT.body(5))).toBeVisible();
});
