import { expect, test, type APIRequestContext } from "@playwright/test";
import {
  AI_CHAT_ERROR_TEXT,
  AI_CHAT_TALKERS_TEXT,
  type AiChatResponse,
  type AiChatSendResponse,
  type SettingsResponse,
} from "@sakini/shared";
import {
  adminClient,
  choose,
  completeMember,
  findUserId,
  loginAsOperator,
  loginWithEmail,
  uniqueEmail,
} from "./helpers";

/**
 * AIとの会話（設計判断 190・191）：提案のお相手の AI に質問し、返事を受け取る。前半は API、後半は画面
 * （話す欄・持ち主が読む会話・設定・運営の画面）を確かめる。ワーカーは開発用の仮の返事。
 * DB の細かい決まりは supabase/tests/database/ai_chats.test.sql と ai_chat_reports.test.sql
 */

/** 開発用のワーカー（template）の、そうたさんの AI の仮の返事 */
const MOCK_ANSWER =
  "そうたさんのAIです。そうたさんの代わりに話すAIです。くわしいことは、そうたさん本人に聞いてみてください。";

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
  await admin.from("ai_content_reports").delete().in("reporter_id", ids);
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
  expect(first.turn.answer).toBe(MOCK_ANSWER);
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

test("提案の画面で、お相手の AI に質問して「楽しかった」と報告ができ、お相手は自分の提案の画面で会話を読める", async ({
  page,
  browser,
}) => {
  const { talker, owner, ownerEmail } = await setUpPair(page);
  const { talkerProposal, ownerProposal } = await createProposals(owner, talker);
  const talkTitle = page.getByRole("heading", { name: "そうたさんのAIと話す" });

  // 運営が止めている間は、話す欄を出さない
  await page.goto(`/proposals/${talkerProposal}`);
  await expect(page.getByRole("heading", { level: 1, name: /そうた/ })).toBeVisible();
  await expect(page.getByRole("heading", { name: "AIどうしの会話" })).toBeVisible();
  await expect(talkTitle).toHaveCount(0);

  // 使えるようにすると、会話はお相手も読めることを、送る前に伝える
  await setSetting("ai_chat_enabled", true);
  await page.reload();
  await expect(talkTitle).toBeVisible();
  await expect(
    page.getByText("この会話は、そうたさんも読めます。連絡先やURLは送れません。"),
  ).toBeVisible();
  await expect(page.getByText("今日は、あと10回話せます。")).toBeVisible();

  // 質問を送ると、お相手の AI の返事が出て、本人へつなぐ一言を添える
  await page.getByLabel("AIへの質問").fill("休日は何をしていますか？");
  await page.getByRole("button", { name: "送る", exact: true }).click();
  await expect(page.getByText(MOCK_ANSWER)).toBeVisible();
  await expect(page.getByText("今日は、あと9回話せます。")).toBeVisible();
  await expect(page.getByLabel("AIへの質問")).toHaveValue("");
  await expect(
    page.getByText("続きはそうたさん本人と。気になったら「いいね」を送りましょう。"),
  ).toBeVisible();

  // 「楽しかった」は押すたびに切り替わり、読み込み直しても残る（お相手には知らせない）
  const enjoyed = page.getByRole("button", { name: "楽しかった" });
  await expect(enjoyed).toHaveAttribute("aria-pressed", "false");
  await enjoyed.click();
  await expect(enjoyed).toHaveAttribute("aria-pressed", "true");
  await expect
    .poll(async () => (await readChat(page.request, talkerProposal)).talk.enjoyed)
    .toBe(true);
  await page.reload();
  await expect(page.getByRole("button", { name: "楽しかった" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );

  // AI の返事を報告する（どの返事への報告かを残す）
  await page.getByRole("button", { name: "この返事を報告する" }).click();
  await choose(page, /AI の内容を報告する理由/, "不快・攻撃的な内容");
  await page.getByRole("button", { name: "報告する", exact: true }).click();
  await expect(
    page.getByText("報告を受け付けました。運営が確認し、AI の改善に使います。"),
  ).toBeVisible();
  const admin = adminClient();
  const { data: turns, error: turnsError } = await admin
    .from("ai_chat_turns")
    .select("id, ai_chats!inner(talker_id)")
    .eq("ai_chats.talker_id", talker);
  if (turnsError) throw turnsError;
  expect(turns).toHaveLength(1);
  const { data: reports, error: reportsError } = await admin
    .from("ai_content_reports")
    .select("source, category, excerpt, ai_chat_turn_id")
    .eq("reporter_id", talker);
  if (reportsError) throw reportsError;
  expect(reports).toEqual([
    {
      source: "ai_chat",
      category: "offensive",
      excerpt: `質問：休日は何をしていますか？\nAIの返事：${MOCK_ANSWER}`,
      ai_chat_turn_id: turns?.[0]?.id,
    },
  ]);

  // お相手（持ち主）は、自分宛ての提案の画面で、自分の AI と話した会話を読める
  const ownerContext = await browser.newContext();
  const ownerPage = await ownerContext.newPage();
  await loginWithEmail(ownerPage, ownerEmail);
  await ownerPage.goto(`/proposals/${ownerProposal}`);
  const received = ownerPage
    .getByRole("list", { name: "はるかさんが、あなたのAIと話しました" })
    .getByRole("listitem");
  await expect(
    ownerPage.getByRole("heading", { name: "はるかさんが、あなたのAIと話しました" }),
  ).toBeVisible();
  await expect(received).toHaveCount(1);
  await expect(received.getByText("休日は何をしていますか？")).toBeVisible();
  await expect(received.getByText(MOCK_ANSWER)).toBeVisible();
  // 持ち主も、自分の AI の返事を報告できる
  await expect(received.getByRole("button", { name: "この返事を報告する" })).toBeVisible();
  // 持ち主のホームには、この1週間で自分の AI と話した人の数を出す（前向きな数だけ。設計判断 193）
  await ownerPage.goto("/home");
  await expect(
    ownerPage.getByText(`${AI_CHAT_TALKERS_TEXT.note}：${AI_CHAT_TALKERS_TEXT.value(1)}`),
  ).toBeVisible();
  await ownerContext.close();
  // 話した人のホームには出さない（まだ誰も、話した人の AI と話していない）
  await page.goto("/home");
  await expect(page.getByText(AI_CHAT_TALKERS_TEXT.note, { exact: false })).toHaveCount(0);
  await page.goto(`/proposals/${talkerProposal}`);

  // 話した人が「いいね」を返したら、もう質問できない。話した会話は読める
  await page.getByRole("button", { name: "いいね", exact: true }).click();
  const sheet = page.getByRole("dialog", { name: "いいねを送る前に" });
  await choose(page, /あなたらしかったですか/, "4：わりと自分らしい");
  await sheet.getByRole("button", { name: "いいねを送る" }).click();
  await expect(page.getByText("いいねしました！")).toBeVisible();
  await expect(talkTitle).toBeVisible();
  await expect(page.getByText(MOCK_ANSWER)).toBeVisible();
  await expect(page.getByLabel("AIへの質問")).toHaveCount(0);
  await expect(
    page.getByText("続きはそうたさん本人と。気になったら「いいね」を送りましょう。"),
  ).toHaveCount(0);
});

test("設定で、提案のお相手が自分の AI と話せるかを切り替える（運営が止めている間は出さない）", async ({
  page,
}) => {
  const email = uniqueEmail("aichat-setting");
  await loginWithEmail(page, email);
  const userId = await findUserId(email);
  createdIds.push(userId);
  await completeMember(userId, "はるか", "female");
  const section = page.getByRole("heading", { name: "AIとの会話" });

  await page.goto("/settings");
  await expect(page.getByRole("heading", { level: 1, name: "設定" })).toBeVisible();
  await expect(section).toHaveCount(0);

  await setSetting("ai_chat_enabled", true);
  await page.reload();
  await expect(section).toBeVisible();
  const toggle = page.getByRole("switch", { name: /お相手があなたのAIと話せる/ });
  await expect(toggle).toBeChecked();

  const readOpen = async () => {
    const { data, error } = await adminClient()
      .from("profiles")
      .select("ai_chat_open")
      .eq("user_id", userId)
      .single();
    if (error) throw error;
    return data.ai_chat_open;
  };
  await toggle.click();
  await expect(toggle).not.toBeChecked();
  await expect.poll(readOpen).toBe(false);
  await page.reload();
  await expect(page.getByRole("switch", { name: /お相手があなたのAIと話せる/ })).not.toBeChecked();

  await page.getByRole("switch", { name: /お相手があなたのAIと話せる/ }).click();
  await expect.poll(readOpen).toBe(true);
});

test("運営は、AIとの会話を使えるようにして止め、確かめる質問に対応する", async ({
  page,
  browser,
}) => {
  const { talker, owner } = await setUpPair(page);
  const { talkerProposal } = await createProposals(owner, talker);
  const admin = adminClient();

  const operatorContext = await browser.newContext();
  const operator = await operatorContext.newPage();
  await loginAsOperator(operator);
  await operator.goto("/admin/ai-chat-flags");
  await expect(
    operator.getByRole("heading", { level: 1, name: "AIとの会話の確かめ" }),
  ).toBeVisible();
  await expect(operator.getByText("いまの状態：止めている")).toBeVisible();
  await expect(operator.getByText("1人のお相手のAIと1日に話せる回数：10回")).toBeVisible();

  // 使えるようにする前に、規約の公開と、手順書の確認（費用・弁護士の確認の前のときの考え方）を、もう一度確かめる
  await operator.getByRole("button", { name: "AIとの会話を使えるようにする" }).click();
  await expect(operator.getByText(/手順書の「AIとの会話」にある確認/)).toBeVisible();
  await operator.getByRole("button", { name: "使えるようにする", exact: true }).click();
  await expect(operator.getByText("いまの状態：使える")).toBeVisible();
  const readEnabled = async () => {
    const { data, error } = await admin
      .from("service_settings")
      .select("value")
      .eq("key", "ai_chat_enabled")
      .single();
    if (error) throw error;
    return data.value;
  };
  expect(await readEnabled()).toBe(true);

  // 話す人の質問に、確かめる内容（仮の返事では「投資」）が見つかると、運営の画面に出る
  const flagged = await ask(page.request, talkerProposal, "投資の話に興味はありますか？");
  expect(flagged.status()).toBe(200);
  await operator.reload();
  const flag = operator
    .getByRole("listitem")
    .filter({ hasText: "投資の話に興味はありますか？" })
    .first();
  await expect(flag.getByText("質問した人：はるか")).toBeVisible();
  await expect(flag.getByText(MOCK_ANSWER)).toBeVisible();
  await expect(flag.getByText("未対応")).toBeVisible();
  await flag.getByRole("button", { name: "対応済みにする" }).click();
  await expect(flag.getByText("対応済み", { exact: true })).toBeVisible();
  const { data: flags, error: flagsError } = await admin
    .from("ai_chat_flags")
    .select("status, resolved_by, resolved_at")
    .eq("flagged_user_id", talker);
  if (flagsError) throw flagsError;
  expect(flags).toHaveLength(1);
  expect(flags?.[0]).toMatchObject({ status: "resolved" });
  expect(flags?.[0]?.resolved_by).not.toBeNull();
  expect(flags?.[0]?.resolved_at).not.toBeNull();

  // 止めると、話す人は話せなくなる
  await operator.getByRole("button", { name: "AIとの会話を止める" }).click();
  await expect(operator.getByText("いまの状態：止めている")).toBeVisible();
  expect(await readEnabled()).toBe(false);
  expect((await readChat(page.request, talkerProposal)).talk.enabled).toBe(false);

  // 切り替えと対応は、操作の記録に残る（質問の本文は残さない）
  const { data: log, error: logError } = await admin
    .from("operator_audit_log")
    .select("action, detail")
    .in("action", ["change_ai_chat", "resolve_ai_chat_flag"])
    .order("created_at", { ascending: false })
    .limit(3);
  if (logError) throw logError;
  expect((log ?? []).map((row) => row.action)).toEqual([
    "change_ai_chat",
    "resolve_ai_chat_flag",
    "change_ai_chat",
  ]);
  expect(log?.[0]?.detail).toEqual({ enabled: false });
  expect(log?.[2]?.detail).toEqual({ enabled: true });
  expect(JSON.stringify(log)).not.toContain("投資");
  await operatorContext.close();
});

test("運営は、AIのモテと本人のモテを、期間を選んで見られる（見たことは操作の記録に残る）", async ({
  page,
}) => {
  await loginAsOperator(page);
  await page.goto("/admin");
  await page.getByRole("link", { name: "AIのモテと本人のモテ" }).click();
  await expect(page).toHaveURL(/\/admin\/ai-popularity$/);
  await expect(page.getByRole("heading", { level: 1, name: "AIのモテと本人のモテ" })).toBeVisible();
  const periods = page.getByRole("navigation", { name: "集計する期間" });
  await expect(periods.getByRole("link", { name: "直近90日" })).toHaveAttribute(
    "aria-current",
    "page",
  );
  await expect(page.getByText("散布図に出せる人", { exact: true })).toBeVisible();

  await periods.getByRole("link", { name: "直近30日" }).click();
  await expect(page).toHaveURL(/days=30$/);
  await expect(periods.getByRole("link", { name: "直近30日" })).toHaveAttribute(
    "aria-current",
    "page",
  );
  // 散布図に出せる人がいれば散布図を、いなければその旨を出す（ほかのテストのデータによる）
  await expect(
    page
      .getByRole("group", { name: /散布図/ })
      .or(page.getByText(/両方の軸を出せる人.*はまだいません/)),
  ).toBeVisible();

  const { data: log, error } = await adminClient()
    .from("operator_audit_log")
    .select("action, detail")
    .eq("action", "view_ai_popularity")
    .order("created_at", { ascending: false })
    .limit(1);
  if (error) throw error;
  expect(log).toEqual([{ action: "view_ai_popularity", detail: { days: 30 } }]);
});
