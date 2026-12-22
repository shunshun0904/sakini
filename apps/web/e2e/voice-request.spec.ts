import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import { VOICE_REQUEST_CHOICES, VOICE_REQUEST_TEXT } from "@sakini/shared";
import { adminClient, completeMember, findUserId, loginWithEmail, uniqueEmail } from "./helpers";

/** 「私らしくない」（設計判断 251）：自分のAIの発言にだけ出し、残した希望は本人があなたのAIの画面で見て消せる */
const created: string[] = [];

test.afterEach(async () => {
  if (created.length === 0) return;
  // 後の日次バッチ（matching.spec.ts）の候補に混ざらないよう、一時停止にする
  await adminClient()
    .from("profiles")
    .update({ status: "paused" })
    .in("user_id", created)
    .eq("status", "active");
  created.length = 0;
});

test("自分のAIの発言に希望を1行残し、あなたのAIの画面で見て消せる", async ({ page }) => {
  const admin = adminClient();
  const partnerEmail = uniqueEmail("voice-partner");
  const { data: partner, error: partnerError } = await admin.auth.admin.createUser({
    email: partnerEmail,
    email_confirm: true,
  });
  if (partnerError) throw partnerError;
  const other = partner.user.id;
  created.push(other);
  await completeMember(other, "そうた", "male");

  const email = uniqueEmail("voice");
  await loginWithEmail(page, email);
  const me = await findUserId(email);
  created.push(me);
  await completeMember(me, "ひかり", "female");

  const session = randomUUID();
  const proposal = randomUUID();
  const expires = new Date(Date.now() + 3 * 24 * 60 * 60 * 1000).toISOString();
  for (const { error } of [
    await admin.from("agent_sessions").insert({
      id: session,
      user_a: me,
      user_b: other,
      engine_name: "mock",
      engine_version: "0.1.0",
      run_date: "2026-01-01",
      status: "done",
    }),
    await admin.from("agent_messages").insert([
      { session_id: session, turn: 1, speaker: "a", content: "休日は本を読みます。" },
      { session_id: session, turn: 2, speaker: "b", content: "いいですね。" },
    ]),
    await admin.from("proposals").insert([
      {
        id: proposal,
        session_id: session,
        user_id: me,
        counterpart_id: other,
        expires_at: expires,
      },
      {
        id: randomUUID(),
        session_id: session,
        user_id: other,
        counterpart_id: me,
        expires_at: expires,
      },
    ]),
  ]) {
    if (error) throw error;
  }

  await page.goto(`/proposals/${proposal}`);
  await expect(page.getByRole("button", { name: /は私らしくない$/ })).toHaveCount(1);
  await page
    .getByRole("button", { name: VOICE_REQUEST_TEXT.openLabel("休日は本を読みます。") })
    .click();
  // よくある希望は選ぶだけで入り、同じ種類のもう片方は外れる（設計判断 260）
  const [casual, polite] = VOICE_REQUEST_CHOICES;
  const field = page.getByLabel(VOICE_REQUEST_TEXT.label);
  await page.getByRole("button", { name: polite.label }).click();
  await expect(field).toHaveValue(polite.request);
  await page.getByRole("button", { name: casual.label }).click();
  await expect(field).toHaveValue(casual.request);
  await expect(page.getByRole("button", { name: polite.label })).toHaveAttribute(
    "aria-pressed",
    "false",
  );
  await page.getByRole("button", { name: VOICE_REQUEST_TEXT.submit }).click();
  await expect(page.getByText(VOICE_REQUEST_TEXT.done)).toBeVisible();
  await page.reload();
  await expect(page.getByText(VOICE_REQUEST_TEXT.saved)).toBeVisible();

  await page.goto("/onboarding/agent");
  await expect(page.getByText(casual.request)).toBeVisible();
  await page.getByRole("button", { name: VOICE_REQUEST_TEXT.removeLabel(casual.request) }).click();
  await expect(page.getByText(casual.request)).toHaveCount(0);
});
