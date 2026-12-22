import { HOME_LIKED_TEXT, PROPOSAL_LIST_TEXT } from "@sakini/shared";
import { expect, test } from "@playwright/test";
import { adminClient, completeMember, findUserId, loginWithEmail, uniqueEmail } from "./helpers";

/** いいねして、お相手の返事を待っている人を、ホームとお相手の一覧で見失わない（設計判断 244） */
const createdIds: string[] = [];

test.afterEach(async () => {
  const ids = createdIds.splice(0);
  if (ids.length === 0) return;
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

test("いいねしたお相手が、ホームとお相手の一覧の「返事を待っています」に出る", async ({ page }) => {
  const admin = adminClient();
  const email = uniqueEmail("liked-waiting");
  await loginWithEmail(page, email);
  const me = await findUserId(email);
  createdIds.push(me);
  await completeMember(me, "なぎ", "female");
  const { data: created, error: createError } = await admin.auth.admin.createUser({
    email: uniqueEmail("liked-waiting-b"),
    email_confirm: true,
  });
  if (createError) throw createError;
  const him = created.user.id;
  createdIds.push(him);
  await completeMember(him, "いつき", "male");

  await page.goto("/home");
  await expect(page.getByRole("heading", { name: HOME_LIKED_TEXT.title })).toHaveCount(0);

  const { data: session, error: sessionError } = await admin
    .from("agent_sessions")
    .insert({
      user_a: him,
      user_b: me,
      engine_name: "mock",
      engine_version: "0.1.0",
      status: "done",
      run_date: new Date().toISOString().slice(0, 10),
    })
    .select("id")
    .single();
  if (sessionError) throw sessionError;
  const { data: proposal, error } = await admin
    .from("proposals")
    .insert({
      session_id: session.id,
      user_id: me,
      counterpart_id: him,
      status: "accepted",
      expires_at: new Date(Date.now() + 2 * 24 * 60 * 60 * 1000).toISOString(),
    })
    .select("id")
    .single();
  if (error) throw error;

  await page.reload();
  const section = page.getByRole("region", { name: HOME_LIKED_TEXT.title });
  await expect(section.getByText(/^お相手の返事の期限：/)).toBeVisible();
  await section.getByRole("link", { name: /いつき/ }).click();
  await expect(page).toHaveURL(new RegExp(`/proposals/${proposal.id}$`));

  await page.goto("/proposals");
  await expect(
    page.getByRole("heading", { name: PROPOSAL_LIST_TEXT.sections.liked }),
  ).toBeVisible();
  await expect(page.getByText(/^いいねしました。お相手の返事を待っています（/)).toBeVisible();
  await expect(page.getByRole("heading", { name: PROPOSAL_LIST_TEXT.sections.past })).toHaveCount(
    0,
  );
});
