import { expect, test, type APIRequestContext } from "@playwright/test";
import {
  AI_CHAT_ERROR_TEXT,
  type AiChatResponse,
  type AiChatSendResponse,
  type SettingsResponse,
} from "@sakini/shared";
import { adminClient, completeMember, findUserId, loginWithEmail, uniqueEmail } from "./helpers";

/**
 * AIとの会話（設計判断 190）：提案のお相手の AI に質問し、返事を受け取る。画面は #233 で作るので、ここでは
 * API を確かめる（ワーカーは開発用の仮の返事。DB の細かい決まりは supabase/tests/database/ai_chats.test.sql）
 */

const createdIds: string[] = [];

async function setSetting(key: string, value: unknown): Promise<void> {
  const { error } = await adminClient().from("service_settings").update({ value }).eq("key", key);
  if (error) throw error;
}

test.afterEach(async () => {
  // 全体のスイッチと上限を、マイグレーションの既定に戻す（ほかのテストに残さない）
  await setSetting("ai_chat_enabled", false);
  await setSetting("ai_chat_turns_per_day", 10);
  if (createdIds.length === 0) return;
  const ids = createdIds.splice(0);
  const admin = adminClient();
  await admin.from("ai_chat_flags").delete().in("flagged_user_id", ids);
  await admin.from("proposals").delete().in("user_id", ids);
  await admin.from("agent_sessions").delete().in("user_a", ids);
  // 後の日次バッチ（matching.spec.ts）の候補に混ざらないよう、一時停止にする
  await admin
    .from("profiles")
    .update({ status: "paused" })
    .in("user_id", ids)
    .eq("status", "active");
});

/** 話す人（ログインしたページの人）と、お相手（持ち主）の利用者を用意する */
async function setUpPair(
  page: Parameters<typeof loginWithEmail>[0],
): Promise<{ talker: string; owner: string; ownerEmail: string }> {
  const admin = adminClient();
  const talkerEmail = uniqueEmail("aichat-talker");
  await loginWithEmail(page, talkerEmail);
  const talker = await findUserId(talkerEmail);
  createdIds.push(talker);
  await completeMember(talker, "はるか", "female");

  const ownerEmail = uniqueEmail("aichat-owner");
  const { data, error } = await admin.auth.admin.createUser({
    email: ownerEmail,
    email_confirm: true,
  });
  if (error) throw error;
  createdIds.push(data.user.id);
  await completeMember(data.user.id, "そうた", "male");
  return { talker, owner: data.user.id, ownerEmail };
}

/** AIどうしの会話と、2人それぞれ宛ての返事待ちの提案を作る */
async function createProposals(
  owner: string,
  talker: string,
): Promise<{ talkerProposal: string; ownerProposal: string }> {
  const admin = adminClient();
  const { data: session, error: sessionError } = await admin
    .from("agent_sessions")
    .insert({
      user_a: owner,
      user_b: talker,
      engine_name: "mock",
      engine_version: "0.1.0",
      status: "done",
      run_date: new Date().toISOString().slice(0, 10),
    })
    .select("id")
    .single();
  if (sessionError) throw sessionError;
  const expiresAt = new Date(Date.now() + 2 * 24 * 60 * 60 * 1000).toISOString();
  const { data: proposals, error } = await admin
    .from("proposals")
    .insert([
      {
        session_id: session.id,
        user_id: talker,
        counterpart_id: owner,
        status: "pending",
        expires_at: expiresAt,
      },
      {
        session_id: session.id,
        user_id: owner,
        counterpart_id: talker,
        status: "pending",
        expires_at: expiresAt,
      },
    ])
    .select("id, user_id");
  if (error) throw error;
  const idOf = (userId: string) => proposals.find((p) => p.user_id === userId)!.id;
  return { talkerProposal: idOf(talker), ownerProposal: idOf(owner) };
}

async function readChat(request: APIRequestContext, proposalId: string): Promise<AiChatResponse> {
  const response = await request.get(`/api/proposals/${proposalId}/ai-chat`);
  expect(response.status()).toBe(200);
  return (await response.json()) as AiChatResponse;
}

function ask(request: APIRequestContext, proposalId: string, question: string) {
  return request.post(`/api/proposals/${proposalId}/ai-chat`, { data: { question } });
}

test("提案のお相手の AI に質問して返事を受け取り、お相手は返事が済んだ会話を読める", async ({
  page,
  browser,
}) => {
  const { talker, owner, ownerEmail } = await setUpPair(page);
  const { talkerProposal, ownerProposal } = await createProposals(owner, talker);

  // 運営が止めている間（マイグレーションの既定）は話せない
  const off = await readChat(page.request, talkerProposal);
  expect(off.talk).toMatchObject({ enabled: false, available: false, turns: [] });
  const offSend = await ask(page.request, talkerProposal, "休日は何をしていますか？");
  expect(offSend.status()).toBe(412);
  expect((await offSend.json()).error.message).toBe(AI_CHAT_ERROR_TEXT.unavailable);

  await setSetting("ai_chat_enabled", true);
  const ready = await readChat(page.request, talkerProposal);
  expect(ready.talk).toMatchObject({
    enabled: true,
    available: true,
    usage: { turnsToday: 0, turnsPerDay: 10, peopleToday: 0, peoplePerDay: 3 },
  });

  // お相手の人物像をもとに、お相手の AI が答える（仮の返事）
  const sent = await ask(page.request, talkerProposal, "  休日は何をしていますか？ ");
  expect(sent.status()).toBe(200);
  const first = (await sent.json()) as AiChatSendResponse;
  expect(first.turn.question).toBe("休日は何をしていますか？");
  expect(first.turn.answer).toBe(
    "そうたさんのAIです。そうたさんの代わりに話すAIです。くわしいことは、そうたさん本人に聞いてみてください。",
  );
  expect(first.turn.answeredAt).not.toBeNull();
  expect(first.usage).toMatchObject({ turnsToday: 1, peopleToday: 1 });

  // 連絡先や URL のある質問は送れない（AI に送らず、1日の回数にも数えない）
  const contact = await ask(page.request, talkerProposal, "連絡は haruka@example.com にください");
  expect(contact.status()).toBe(400);
  expect((await contact.json()).error.message).toBe(AI_CHAT_ERROR_TEXT.contactBlocked);

  // 運営が確かめる内容（仮の返事では「投資」）が見つかった質問は、運営に知らせ、お相手には見せない
  const flagged = await ask(page.request, talkerProposal, "投資の話に興味はありますか？");
  expect(flagged.status()).toBe(200);
  const { data: flags, error: flagsError } = await adminClient()
    .from("ai_chat_flags")
    .select("category, excerpt, status")
    .eq("flagged_user_id", talker);
  if (flagsError) throw flagsError;
  expect(flags).toEqual([
    { category: "solicitation", excerpt: "投資の話に興味はありますか？", status: "open" },
  ]);

  const talk = await readChat(page.request, talkerProposal);
  expect(talk.talk.turns.map((t) => t.question)).toEqual([
    "休日は何をしていますか？",
    "投資の話に興味はありますか？",
  ]);
  expect(talk.talk.usage.turnsToday).toBe(2);
  expect(talk.talk.enjoyed).toBe(false);
  expect(talk.received).toEqual([]);

  // 「楽しかった」を付ける
  const enjoyed = await page.request.put(`/api/proposals/${talkerProposal}/ai-chat/enjoyed`, {
    data: { enjoyed: true },
  });
  expect(enjoyed.status()).toBe(200);
  expect((await readChat(page.request, talkerProposal)).talk.enjoyed).toBe(true);

  // お相手（持ち主）は、自分宛ての提案から、返事が済んだ会話を読める（運営が確かめる質問は除く）
  const ownerContext = await browser.newContext();
  const ownerPage = await ownerContext.newPage();
  await loginWithEmail(ownerPage, ownerEmail);
  const received = await readChat(ownerPage.request, ownerProposal);
  expect(received.received.map((t) => [t.question, t.answer])).toEqual([
    ["休日は何をしていますか？", first.turn.answer],
  ]);
  expect(received.talk.turns).toEqual([]);
  // 話す人宛ての提案は、持ち主からは読めない
  expect((await ownerPage.request.get(`/api/proposals/${talkerProposal}/ai-chat`)).status()).toBe(
    404,
  );
  await ownerContext.close();
});

test("お相手が受け付けない設定にしたら話せず、1日の回数を超えたら送れない", async ({ page }) => {
  const { talker, owner } = await setUpPair(page);
  const { talkerProposal } = await createProposals(owner, talker);
  await setSetting("ai_chat_enabled", true);
  const admin = adminClient();

  // 自分の設定：提案のお相手が、自分の AI と話せるか（既定はオン）
  const closed = await page.request.patch("/api/settings", { data: { aiChatOpen: false } });
  expect(closed.status()).toBe(200);
  expect(((await closed.json()) as SettingsResponse).aiChatOpen).toBe(false);
  const { data: mine } = await admin
    .from("profiles")
    .select("ai_chat_open")
    .eq("user_id", talker)
    .single();
  expect(mine?.ai_chat_open).toBe(false);

  // お相手が受け付けない設定にしていると話せない（理由は分けて伝えない）
  const { error: ownerError } = await admin
    .from("profiles")
    .update({ ai_chat_open: false })
    .eq("user_id", owner);
  if (ownerError) throw ownerError;
  expect((await readChat(page.request, talkerProposal)).talk.available).toBe(false);
  const refused = await ask(page.request, talkerProposal, "好きな食べ物は？");
  expect(refused.status()).toBe(412);
  expect((await refused.json()).error.message).toBe(AI_CHAT_ERROR_TEXT.unavailable);

  // 1日に話せる回数（運営が変えられる）を超えたら送れない
  const { error: reopenError } = await admin
    .from("profiles")
    .update({ ai_chat_open: true })
    .eq("user_id", owner);
  if (reopenError) throw reopenError;
  await setSetting("ai_chat_turns_per_day", 1);
  expect((await ask(page.request, talkerProposal, "好きな食べ物は？")).status()).toBe(200);
  const limited = await ask(page.request, talkerProposal, "休日は何をしていますか？");
  expect(limited.status()).toBe(429);
  expect((await limited.json()).error.message).toBe(AI_CHAT_ERROR_TEXT.turnsLimited);
});
