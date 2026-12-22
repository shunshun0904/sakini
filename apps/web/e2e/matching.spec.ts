import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { devices, expect, test, type Page } from "@playwright/test";
import {
  CHAT_TEXT,
  END_MATCH_TEXT,
  HIDDEN_MESSAGE_BODY,
  MESSAGE_CAUTION_NOTES,
  PROPOSAL_LIST_TEXT,
  TALK_TEXT,
  TERMS_VERSION,
} from "@sakini/shared";
import {
  adminClient,
  choose,
  ensureOperator,
  loginAsOperator,
  loginWithEmail,
  uniqueEmail,
  waitForMail,
} from "./helpers";

/**
 * M3：日次バッチ → AIマッチング → AI どうしの数晩の会話（設計判断 197）→ 双方の「いいね」で本マッチング
 * → メッセージ（Realtime）→ 通報とブロック → 運営の対応（メッセージの非表示・利用停止）。
 * 年齢確認までの手続きは onboarding.spec.ts で確かめているので、ここでは DB に直接用意する。
 * 会話は毎晩のバッチで1晩ずつ進み、発言は見える時刻から少しずつ届く。夜と時刻を待たずに、DB の時刻を
 * ずらして進める（revealTalk・openLikes・nextNight）。
 */

const OPERATOR_EMAIL = "ops-e2e@example.com";
const WORKER_DIR = fileURLToPath(new URL("../../worker", import.meta.url));
const PHOTO_FIXTURE = fileURLToPath(new URL("./fixtures/sample-photo.jpg", import.meta.url));

type Member = { id: string; email: string; name: string };

/**
 * SCREENSHOTS_DIR を付けて実行したときだけ、主要画面のスクリーンショットを撮る。
 * 画面全体を撮るときは、固定表示の上部と下部のバーが途中に写り込まないよう、撮る間だけ固定を外す。
 */
async function snap(
  page: Page,
  name: string,
  { full = true, settle = 0 }: { full?: boolean; settle?: number } = {},
) {
  const dir = process.env.SCREENSHOTS_DIR;
  if (!dir) return;
  mkdirSync(dir, { recursive: true });
  // 動きのある画面は、動き終わるのを待ってから撮る（ミリ秒）
  if (settle > 0) await page.waitForTimeout(settle);
  const style = full
    ? await page.addStyleTag({
        content: "header.sticky, .sticky, .fixed.bottom-0 { position: static !important; }",
      })
    : null;
  await page.screenshot({ path: `${dir}/${name}.png`, fullPage: full });
  await style?.evaluate((el) => (el as Element).remove());
}

async function prepareMember(
  name: string,
  birthDate: string,
  gender: "female" | "male",
): Promise<Member> {
  const seeking = gender === "female" ? "male" : "female";
  const admin = adminClient();
  const email = uniqueEmail("e2e-m3");
  const { data, error } = await admin.auth.admin.createUser({ email, email_confirm: true });
  if (error) throw error;
  const id = data.user.id;
  const now = new Date().toISOString();
  const { error: profileError } = await admin
    .from("profiles")
    .update({
      display_name: name,
      gender,
      seeking_gender: seeking,
      birth_date: birthDate,
      prefecture: "13",
      status: "active",
      consented_at: now,
      terms_version: TERMS_VERSION,
      questionnaire_completed_at: now,
      age_verified_at: now,
    })
    .eq("user_id", id);
  if (profileError) throw profileError;
  const { error: personaError } = await admin.rpc("create_persona_version", {
    p_user_id: id,
    p_persona_text: `${name}さんは都内で働く会社員です。休日は旅行やおいしいお店めぐりを楽しんでいます。`,
    p_hard_constraints: {
      gender,
      seeking_gender: seeking,
      age_range: { min: 25, max: 45 },
      prefectures: ["13"],
      smoking: "never",
      partner_smoking: "any",
      wants_children: "undecided",
      children_dealbreaker: false,
    },
    p_style: {
      tone: "polite",
      message_length: "medium",
      emoji: "none",
      humor: "medium",
      interests: ["travel", "gourmet"],
      values: {
        life_priorities: ["family", "hobbies"],
        marriage_intent: "within_3_years",
        contact_frequency: "few_days",
        weekend_style: "both",
      },
    },
    p_generator_name: "template",
    p_generator_version: "0.1.0",
  });
  if (personaError) throw personaError;
  // お相手の画面に出す写真として、運営が承認済みの写真を用意する（写真は男女とも任意）
  if (gender === "female") {
    const path = `${id}/face.jpg`;
    const { error: uploadError } = await admin.storage
      .from("photos")
      .upload(path, readFileSync(PHOTO_FIXTURE), { contentType: "image/jpeg" });
    if (uploadError) throw uploadError;
    const { error: photoError } = await admin
      .from("photos")
      .insert({ user_id: id, storage_path: path, review_status: "approved" });
    if (photoError) throw photoError;
  }
  return { id, email, name };
}

/** 前回までの実行で残った、このテストの利用者を一時停止にする（今回の組だけをバッチの対象にする） */
async function pauseLeftoverMembers(keep: string[]): Promise<void> {
  const admin = adminClient();
  const ids: string[] = [];
  for (let page = 1; page < 50; page += 1) {
    const { data, error } = await admin.auth.admin.listUsers({ page, perPage: 200 });
    if (error) throw error;
    for (const u of data.users) {
      if (u.email?.startsWith("e2e-m3-") && !keep.includes(u.id)) ids.push(u.id);
    }
    if (data.users.length < 200) break;
  }
  for (let i = 0; i < ids.length; i += 100) {
    await admin
      .from("profiles")
      .update({ status: "paused" })
      .in("user_id", ids.slice(i, i + 100))
      .eq("status", "active");
  }
}

/**
 * これまでのメッセージの一覧。送ったことは、ページ全体ではなくこの一覧で確かめる。React は入力欄（textarea）の文字を
 * その中身にも写すので、ページ全体で同じ文を探すと、書き込みが済む前に入力欄に一致して先へ進んでしまい、お相手の画面の
 * 読み直しが書き込みより先になる（未読の数が出ず、ときどき落ちていた原因）
 */
function chatHistory(page: Page) {
  return page.getByRole("list", { name: "これまでのメッセージ" });
}

/** 吹き出しは送り終える前に出る（設計判断 253）ので、次へ進む前に、サーバーに届いたことを確かめる */
async function expectSent(page: Page) {
  await expect(chatHistory(page).getByText(CHAT_TEXT.sending)).toHaveCount(0);
  await expect(chatHistory(page).getByRole("alert")).toHaveCount(0);
}

/** days 日前の日時（ISO 形式） */
function daysAgo(days: number): string {
  return new Date(Date.now() - days * 86_400_000).toISOString();
}

/** 日次バッチを1回動かし、最後に出力される集計（JSON）を返す */
function runDailyBatch(): Record<string, unknown> {
  const stdout = execFileSync("uv", ["run", "python", "-m", "sakini_worker.batch"], {
    cwd: WORKER_DIR,
    encoding: "utf8",
    timeout: 120_000,
  });
  const last = stdout.trim().split("\n").at(-1) ?? "{}";
  return JSON.parse(last) as Record<string, unknown>;
}

/**
 * 10分ごとのジョブ（メッセージと、AI どうしの会話の知らせ）を1回動かし、会話の知らせの集計を返す
 * （AIマッチングの始まり started・会話の終わり ended。設計判断 197）
 */
function runNotifications(): Record<string, unknown> {
  const stdout = execFileSync(
    "uv",
    ["run", "python", "-m", "sakini_worker.message_notifications"],
    {
      cwd: WORKER_DIR,
      encoding: "utf8",
      timeout: 120_000,
    },
  );
  const line = stdout
    .trim()
    .split("\n")
    .findLast((l) => l.startsWith('{"talks"'));
  return (JSON.parse(line ?? "{}") as { talks?: Record<string, unknown> }).talks ?? {};
}

/** 2人の AI どうしの会話（どちらが a の側でもよい） */
async function findSession(x: string, y: string) {
  const { data, error } = await adminClient()
    .from("agent_sessions")
    .select("id, status, days_done, talk_days, ended_reason")
    .or(`and(user_a.eq.${x},user_b.eq.${y}),and(user_a.eq.${y},user_b.eq.${x})`)
    .single();
  if (error) throw error;
  return data as {
    id: string;
    status: string;
    days_done: number;
    talk_days: number;
    ended_reason: string | null;
  };
}

/**
 * 見える時刻を待たずに、これまでの晩の発言を見えるようにする（発言の順のまま、1分ずつ過去へずらす）。
 * 提案の見せ始め（opens_at）は最初の発言に、会話が終わっていれば、会話の終わり（talk_ends_at）と
 * AIの感想（判定）は最後の発言に合わせる
 */
async function revealTalk(sessionId: string): Promise<void> {
  const admin = adminClient();
  const { data: messages, error } = await admin
    .from("agent_messages")
    .select("id")
    .eq("session_id", sessionId)
    .not("visible_at", "is", null)
    .order("turn");
  if (error) throw error;
  if (!messages?.length) throw new Error(`no messages in ${sessionId}`);
  const now = Date.now();
  const at = (i: number) => new Date(now - (messages.length - i) * 60_000).toISOString();
  const updates = await Promise.all(
    messages.map((m: { id: number }, i: number) =>
      admin
        .from("agent_messages")
        .update({ visible_at: at(i) })
        .eq("id", m.id),
    ),
  );
  const failed = updates.find((u) => u.error);
  if (failed?.error) throw failed.error;
  const last = at(messages.length - 1);
  for (const { error: e } of [
    await admin
      .from("proposals")
      .update({ opens_at: at(0) })
      .eq("session_id", sessionId),
    await admin
      .from("proposals")
      .update({ talk_ends_at: last })
      .eq("session_id", sessionId)
      .not("talk_ends_at", "is", null),
    await admin.from("agent_judgments").update({ visible_at: last }).eq("session_id", sessionId),
  ]) {
    if (e) throw e;
  }
}

/** いいねの受け付けを始める（2晩目の朝6時を待つ代わり） */
async function openLikes(sessionId: string): Promise<void> {
  const { error } = await adminClient()
    .from("proposals")
    .update({ likes_from: new Date(Date.now() - 60_000).toISOString() })
    .eq("session_id", sessionId);
  if (error) throw error;
}

/**
 * 次の晩へ進める。日次バッチは、続きを1日に1晩だけ話す（前に話したバッチの日より後の日だけ）ので、
 * 前に話した日を前日（日本時間）にする
 */
async function nextNight(sessionId: string): Promise<void> {
  const yesterday = new Date(Date.now() + 9 * 3_600_000 - 86_400_000).toISOString().slice(0, 10);
  const { error } = await adminClient()
    .from("agent_sessions")
    .update({ last_talk_on: yesterday })
    .eq("id", sessionId)
    .eq("status", "talking");
  if (error) throw error;
}

/**
 * 毎晩の自動のAIマッチングを止める（設計判断 197）。2晩目からのバッチで、ほかの人と新しく組まないようにする
 * （途中の会話は続く）
 */
async function stopAutoMatching(ids: string[]): Promise<void> {
  const { error } = await adminClient()
    .from("profiles")
    .update({ auto_matching: false })
    .in("user_id", ids);
  if (error) throw error;
}

test.describe("M3：日次バッチから AIマッチング・数晩の会話・本マッチング・メッセージ・通報まで", () => {
  let a: Member;
  let b: Member;

  test.beforeAll(async () => {
    await ensureOperator(OPERATOR_EMAIL);
    a = await prepareMember("あおい", "1994-05-10", "female");
    b = await prepareMember("かなた", "1992-09-20", "male");
    await pauseLeftoverMembers([a.id, b.id]);
  });

  test.afterAll(async () => {
    // 後の実行の日次バッチに混ざらないよう、作った利用者を一時停止にする
    await adminClient()
      .from("profiles")
      .update({ status: "paused" })
      .in("user_id", [a.id, b.id])
      .eq("status", "active");
  });

  test("AIマッチングしたお相手と、AIどうしの数晩の会話を読んでから双方が「いいね」すると本マッチングになり、通報で運営が利用停止にできる", async ({
    page,
    browser,
  }) => {
    test.setTimeout(300_000);

    // 1. 日次バッチ（1晩目）：2人を AIマッチングし、AIどうしが1晩目を話す（設計判断 197）。
    //    最初の発言が見えたら、10分ごとのジョブがお互いに知らせる（メールにお相手の名前は書かない）
    const first = runDailyBatch();
    expect(first.created_sessions).toBeGreaterThanOrEqual(1);
    expect(first.started_talks).toBeGreaterThanOrEqual(1);
    const session = await findSession(a.id, b.id);
    expect(session).toMatchObject({ status: "talking", days_done: 1, talk_days: 3 });
    // 2晩目からは、ほかの人と新しく組まないよう、毎晩の自動のAIマッチングを止める（途中の会話は続く）
    await stopAutoMatching([a.id, b.id]);
    await revealTalk(session.id);
    expect(runNotifications().started).toBeGreaterThanOrEqual(2);
    const startMail = await waitForMail(a.email, "AIマッチングしました");
    expect(startMail.text).not.toContain(b.name);
    await waitForMail(b.email, "AIマッチングしました");
    const { data: proposal, error: proposalError } = await adminClient()
      .from("proposals")
      .select("id, likes_from")
      .eq("session_id", session.id)
      .eq("user_id", a.id)
      .single();
    if (proposalError) throw proposalError;
    const likesFrom = proposal.likes_from as string;

    // 2. あおい：ホームのカードは、AIどうしが話している途中（1日目）。相性の目安と AIの感想は会話が終わってから。
    //    いいねは2晩目の朝6時から（押せない。API も受け付けない）。見送るのはいつでもできる
    await loginWithEmail(page, a.email);
    await page.goto("/home");
    await expect(page.getByRole("heading", { name: "AIがお相手と話しています" })).toBeVisible();
    const card = page.getByRole("link", { name: /かなた.*34歳/ });
    await expect(card.getByText(TALK_TEXT.progress(1, 3))).toBeVisible();
    await expect(
      card.getByText(TALK_TEXT.likesFromShort(likesFrom), { exact: true }),
    ).toBeVisible();
    await expect(card.getByText(/相性 \d+%/)).toHaveCount(0);
    await snap(page, "m3-01-home");
    await card.click();
    await expect(page.getByRole("heading", { level: 1, name: /かなた/ })).toBeVisible();
    await expect(
      page.getByRole("status").filter({ hasText: TALK_TEXT.progress(1, 3) }),
    ).toContainText(
      `${TALK_TEXT.likesFrom(likesFrom)}${TALK_TEXT.declineAnytime}${TALK_TEXT.impressionLater}`,
    );
    await expect(
      page.getByRole("list", { name: "AIどうしの会話（1日目）" }).getByRole("listitem"),
    ).toHaveCount(6);
    // その日の発言はすべて見えているので、続きは次の日（設計判断 242）
    await expect(page.getByText(/^続きは、(今日|明日)また届きます。$/)).toBeVisible();
    await expect(
      page.getByRole("heading", { name: TALK_TEXT.impressionTitle, exact: true }),
    ).toHaveCount(0);
    await expect(page.getByRole("button", { name: "いいね", exact: true })).toBeDisabled();
    await expect(page.getByRole("button", { name: "見送る", exact: true })).toBeEnabled();
    const early = await page.request.post(`/api/proposals/${proposal.id}/respond`, {
      data: { decision: "accepted", likenessRating: 4 },
    });
    expect(early.status()).toBe(412);
    await snap(page, "m3-02-profile");

    // 3. 2晩目（夜を待たずに進める）：会話の続きが届き、いいねできるようになる。あおいは会話の途中で「いいね」
    await nextNight(session.id);
    const second = runDailyBatch();
    expect(second.talks_to_continue).toBeGreaterThanOrEqual(1);
    expect(await findSession(a.id, b.id)).toMatchObject({ status: "talking", days_done: 2 });
    await revealTalk(session.id);
    await openLikes(session.id);
    await page.reload();
    await expect(
      page.getByRole("status").filter({ hasText: TALK_TEXT.progress(2, 3) }),
    ).toContainText(TALK_TEXT.likesOpenDuringTalk);
    await expect(
      page.getByRole("list", { name: "AIどうしの会話（2日目）" }).getByRole("listitem"),
    ).toHaveCount(6);
    // いいね → 本人らしさを選ぶまで送れない。ここは動きありで流す（いいねの粒と、送ったあとのハート。設計判断 116）
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await page.getByRole("button", { name: "いいね", exact: true }).click();
    const sheet = page.getByRole("dialog", { name: "いいねを送る前に" });
    await expect(sheet.getByRole("button", { name: "いいねを送る" })).toBeDisabled();
    await choose(page, /あなたらしかったですか/, "4：わりと自分らしい");
    await snap(page, "m3-03-like", { full: false, settle: 600 });
    await sheet.getByRole("button", { name: "いいねを送る" }).click();
    await expect(page.getByText("いいねしました！")).toBeVisible();
    await expect(page.getByText(TALK_TEXT.likedDuringTalk(b.name))).toBeVisible();
    await page.emulateMedia({ reducedMotion: "reduce" });

    // 4. 3晩目（最後の晩）：あおいがいいねしても、会話は最後まで続く。会話が終わると、AIの感想（あなたの AI の
    //    判定の理由と相性の目安）が届き、お互いに知らせる
    await nextNight(session.id);
    const third = runDailyBatch();
    expect(third.finished_talks).toBeGreaterThanOrEqual(1);
    expect(await findSession(a.id, b.id)).toMatchObject({
      status: "done",
      days_done: 3,
      ended_reason: "completed",
    });
    await revealTalk(session.id);
    expect(runNotifications().ended).toBeGreaterThanOrEqual(2);
    await waitForMail(a.email, "AIどうしの会話が終わりました");
    await waitForMail(b.email, "AIどうしの会話が終わりました");
    await page.reload();
    await expect(
      page.getByRole("heading", { name: TALK_TEXT.impressionTitle, exact: true }),
    ).toBeVisible();
    // 相性の目安（2人の AI の判定の点数の平均。設計判断 90）
    const percent = Number(
      /相性 (\d+)%/.exec((await page.getByText(/^相性 \d+%$/).textContent()) ?? "")?.[1],
    );
    expect(percent).toBeGreaterThanOrEqual(0);
    expect(percent).toBeLessThanOrEqual(100);
    await expect(page.getByText("AIどうしの会話からの目安です")).toBeVisible();
    for (const day of [1, 2, 3]) {
      await expect(
        page.getByRole("list", { name: `AIどうしの会話（${day}日目）` }).getByRole("listitem"),
      ).toHaveCount(6);
    }
    await expect(page.getByText(/^続きは、(今日|明日)また届きます。$/)).toHaveCount(0);
    await expect(
      page.getByText(/かなたさんの返事を待っています。お互いに「いいね」したら本マッチング/),
    ).toBeVisible();
    await snap(page, "m3-03a-impression");

    // 5. かなた：別の端末で。会話が終わって返事を待っているお相手がホームに出る。会話の全体と AIの感想を
    //    読んで「いいね」→ 本マッチング成立（お祝いの画面は動きありで流す）。先にいいねしたあおいにメールが届く
    const bContext = await browser.newContext({
      ...devices["Pixel 7"],
      reducedMotion: "no-preference",
    });
    const bPage = await bContext.newPage();
    await loginWithEmail(bPage, b.email);
    await bPage.goto("/home");
    await expect(bPage.getByRole("heading", { name: "AIが先に話しておきました" })).toBeVisible();
    const bCard = bPage.getByRole("link", { name: /あおい.*32歳/ });
    await expect(bCard.getByText(`相性 ${percent}%`)).toBeVisible();
    await expect(bCard.getByText(/^回答期限：/)).toBeVisible();
    await bCard.click();
    await expect(bPage.getByText(TALK_TEXT.ended)).toBeVisible();
    await expect(
      bPage.getByText("会話の全体と「AIの感想」を読んで、本マッチングするか決めましょう。"),
    ).toBeVisible();
    await expect(
      bPage.getByRole("heading", { name: TALK_TEXT.impressionTitle, exact: true }),
    ).toBeVisible();
    await snap(bPage, "m3-03b-ended", { settle: 600 });
    await bPage.getByRole("button", { name: "いいね", exact: true }).click();
    await choose(bPage, /あなたらしかったですか/, "5：とても自分らしい");
    await bPage.getByRole("button", { name: "いいねを送る" }).click();
    await expect(bPage.getByRole("heading", { name: "本マッチングしました！" })).toBeVisible();
    await snap(bPage, "m3-04-matched", { full: false, settle: 2200 });
    await waitForMail(a.email, "本マッチングしました");

    // 6. かなた（男性・無料会員）：本マッチング後のメッセージは有料会員から。申し込みは決済の準備中
    await bPage.getByRole("link", { name: "メッセージを送る" }).click();
    await expect(bPage).toHaveURL(/\/messages\/[0-9a-f-]{36}$/);
    await expect(
      bPage.getByText("メッセージを読む・送るには、有料会員への登録が必要です。"),
    ).toBeVisible();
    await expect(bPage.getByText("月額 2,980円（税込）")).toBeVisible();
    await expect(bPage.getByLabel("メッセージを入力")).toHaveCount(0);
    await snap(bPage, "m3-05-locked");
    const bChatUrl = bPage.url();
    // 申し込みは、最終確認画面（特定商取引法 第12条の6。設計判断 110）で内容を見せてから支払いの画面へ移る
    await bPage.getByRole("button", { name: "有料会員になってメッセージする" }).click();
    await expect(
      bPage.getByRole("heading", { level: 1, name: "お申し込み内容の最終確認" }),
    ).toBeVisible();
    const terms = bPage.getByLabel("お申し込みの内容");
    await expect(
      terms.getByText("月額 2,980円（税込）。解約するまで、1か月ごとにかかります。"),
    ).toBeVisible();
    await expect(
      terms.getByText(/次の更新日より前に解約すると、次のお支払いはありません/),
    ).toBeVisible();
    await snap(bPage, "m3-05a-confirm");
    // 3・6・12か月のプラン（設計判断 131）：選ぶと、そのプランの期間・総額・返金の決まりに切り替わる
    const plans = bPage.getByRole("navigation", { name: "プランを選んでください" });
    await expect(plans.getByRole("link")).toHaveCount(4);
    await expect(plans.getByRole("link", { name: /1か月プラン/ })).toHaveAttribute(
      "aria-current",
      "true",
    );
    await plans.getByRole("link", { name: /12か月プラン/ }).click();
    await expect(bPage).toHaveURL(/plan=12/);
    await expect(plans.getByRole("link", { name: /12か月プラン/ })).toHaveAttribute(
      "aria-current",
      "true",
    );
    await expect(
      terms.getByText(
        "12か月 23,760円（税込・1か月あたり 1,980円）。12か月分をまとめてお支払いいただき、解約するまで、12か月ごとに同じ額がかかります。",
      ),
    ).toBeVisible();
    await expect(terms.getByText(/期間の途中で退会したときは、ご請求により/)).toBeVisible();
    await snap(bPage, "m3-05a2-confirm-12-months");
    await bPage.getByRole("button", { name: "この内容で申し込む（カードの入力へ）" }).click();
    await expect(bPage.getByText("有料会員の申し込みは準備中です")).toBeVisible();
    await bPage.goto(bChatUrl);
    // 料金プランのページ：無料会員として、自分の列と申し込みのボタンが出る
    await bPage.getByRole("link", { name: "料金プラン", exact: true }).click();
    await expect(bPage.getByRole("heading", { level: 1, name: "料金プラン" })).toBeVisible();
    const bPlan = bPage.getByRole("region", { name: /あなたのプラン/ });
    await expect(bPlan.getByText("無料会員", { exact: true })).toBeVisible();
    await expect(bPlan.getByRole("button", { name: "有料会員になる" })).toBeVisible();
    await expect(bPlan.getByText("月額 2,980円（税込）")).toBeVisible();
    await expect(bPage.getByRole("cell", { name: /2,980円/ })).toBeVisible();
    await snap(bPage, "m3-05b-pricing-free");
    await bPage.goto(bChatUrl);

    // 7. あおい（女性・無料）：最初のメッセージを送る（例文をタップすると入力欄に入る）
    await page.goto("/messages");
    await page.getByRole("link", { name: /かなた/ }).click();
    await expect(page.getByText("かなたさんと本マッチングしました！")).toBeVisible();
    await snap(page, "m3-06-first-message");
    await page.getByRole("button", { name: /AIどうしの会話を読んで/ }).click();
    await expect(page.getByLabel("メッセージを入力")).toHaveValue(/はじめまして、あおいです！/);
    await page.getByLabel("メッセージを入力").fill("はじめまして、あおいです。");
    await page.getByRole("button", { name: "送信" }).click();
    await expect(chatHistory(page).getByText("はじめまして、あおいです。")).toBeVisible();
    await expectSent(page);

    // 8. かなた：届いたことと件数は分かるが、読むには有料会員が必要
    await bPage.reload();
    await expect(bPage.getByText("あおいさんからメッセージが1件届いています")).toBeVisible();
    await expect(bPage.getByText("はじめまして、あおいです。")).toHaveCount(0);
    await bPage.goto("/messages");
    await expect(bPage.getByText("メッセージが届いています（有料会員で読めます）")).toBeVisible();

    // 9. かなたが有料会員になる（決済サービスの Webhook の代わりに DB へ記録する）と、読めて返信できる
    const { error: subscribeError } = await adminClient()
      .from("subscriptions")
      .insert({
        user_id: b.id,
        customer_id: "cus_e2e",
        subscription_id: `sub_e2e_${Date.now()}`,
        status: "active",
        current_period_end: new Date(Date.now() + 30 * 86_400_000).toISOString(),
      });
    if (subscribeError) throw subscribeError;
    await bPage.goto("/mypage");
    await expect(bPage.getByText("有料会員", { exact: true })).toBeVisible();
    await snap(bPage, "m3-07-mypage-member");
    await page.goto("/home"); // あおいはチャットを離れる（未読の数を確かめるため）
    await bPage.goto("/messages");
    await bPage.getByRole("link", { name: /あおい/ }).click();
    await expect(bPage.getByText("はじめまして、あおいです。")).toBeVisible();
    await bPage.getByLabel("メッセージを入力").fill("はじめまして、かなたです。");
    await bPage.getByRole("button", { name: "送信" }).click();
    await expect(chatHistory(bPage).getByText("はじめまして、かなたです。")).toBeVisible();
    await expectSent(bPage);

    // 10. あおい：画面下のタブとメッセージ一覧に未読が出る。開くと読め、未読は消える
    await page.reload();
    await expect(page.getByRole("link", { name: "メッセージ（未読1件）" })).toBeVisible();
    await page.goto("/messages");
    await expect(page.getByLabel("未読1件", { exact: true })).toBeVisible();
    await snap(page, "m3-08-messages");
    const markedRead = page.waitForResponse(
      (r) => r.url().includes("/rest/v1/rpc/mark_match_read") && r.ok(),
    );
    await page.getByRole("link", { name: /かなた/ }).click();
    await expect(page.getByText("はじめまして、かなたです。")).toBeVisible();
    await markedRead;
    await page.goto("/messages");
    await expect(page.getByRole("link", { name: "メッセージ", exact: true })).toBeVisible();
    await page.getByRole("link", { name: /かなた/ }).click();

    // 11. かなたの返信は、開いたままのあおいの画面に Realtime で届く
    await bPage.getByLabel("メッセージを入力").fill("週末はカフェ巡りをしています！");
    await bPage.getByRole("button", { name: "送信" }).click();
    await expect(page.getByText("週末はカフェ巡りをしています！")).toBeVisible();
    await snap(page, "m3-09-chat");

    // 11b. お金・投資の話を含むメッセージには、受け取ったあおいの画面にだけ注意が出る（設計判断 79）
    await bPage.getByLabel("メッセージを入力").fill("いい副業の話があるので聞いてください");
    await bPage.getByRole("button", { name: "送信" }).click();
    await expect(page.getByText("いい副業の話があるので聞いてください")).toBeVisible();
    await expect(page.getByText(MESSAGE_CAUTION_NOTES.money)).toBeVisible();
    await expect(bPage.getByText(MESSAGE_CAUTION_NOTES.money)).toHaveCount(0);

    // 12. あおいが通報（同時にブロック）→ 本マッチングは終了し、運営にメールが届く
    await page.getByRole("button", { name: "メニュー" }).click();
    await page.getByRole("button", { name: "通報する" }).click();
    await expect(page.getByRole("button", { name: "通報する" })).toBeDisabled();
    await choose(page, /通報する理由/, "暴言・嫌がらせ・性的な言動");
    await page.getByLabel("くわしい内容").fill("E2E テスト：不適切な発言がありました");
    await page.getByRole("button", { name: "通報する" }).click();
    await expect(page.getByText("通報を受け付け、ブロックしました。")).toBeVisible();
    await waitForMail(process.env.MAIL_OPERATOR_TO ?? "ops@sakini.local", "通報がありました");
    await page.reload();
    await expect(page.getByText("この本マッチングは終了しました")).toBeVisible();
    await bPage.reload();
    await expect(bPage.getByText("この本マッチングは終了しました")).toBeVisible();
    await expect(bPage.getByLabel("メッセージを入力")).toHaveCount(0);

    // 13. 運営：通報に付いた本マッチングのメッセージを確かめ、かなたのメッセージを非表示にして、利用停止にする
    const operatorContext = await browser.newContext();
    const operator = await operatorContext.newPage();
    await loginAsOperator(operator);
    // 注意のメッセージ：運営が確かめて「問題なし」にすると、確かめていない一覧から外れる
    await operator.goto("/admin/message-cautions");
    const caution = operator
      .getByRole("list", { name: "確かめていないメッセージ" })
      .getByRole("listitem")
      .filter({ hasText: "いい副業の話があるので聞いてください" });
    await expect(caution.getByText("お金・投資・副業の話")).toBeVisible();
    await caution.getByRole("button", { name: "問題なし" }).click();
    await expect(caution).toHaveCount(0);
    await operator.goto("/admin/reports");
    await operator
      .getByRole("link", { name: /かなたさんへの通報/ })
      .first()
      .click();
    await expect(operator.getByText(b.id)).toBeVisible();
    await expect(operator.getByText("週末はカフェ巡りをしています！")).toBeVisible();
    await snap(operator, "m3-10-admin-report");
    const reported = operator
      .getByRole("listitem")
      .filter({ hasText: "週末はカフェ巡りをしています！" });
    await reported.getByRole("button", { name: "非表示にする" }).click();
    // 運営には元の本文と「非表示中」が見え、記録が残る。元に戻すボタンに替わる
    await expect(reported.getByText("非表示中")).toBeVisible();
    await expect(reported.getByRole("button", { name: "元に戻す" })).toBeVisible();
    await expect(operator.getByText("メッセージを非表示", { exact: true })).toBeVisible();
    // あおいの開いたままの画面では、Realtime で決まった文言に置き換わる
    await expect(page.getByText(HIDDEN_MESSAGE_BODY)).toBeVisible();
    await expect(page.getByText("週末はカフェ巡りをしています！")).toHaveCount(0);
    await operator.getByRole("button", { name: "利用停止にする" }).click();
    await operator.getByRole("button", { name: "利用停止にして対応済みにする" }).click();
    await expect(operator.getByText("対応済み", { exact: true })).toBeVisible();
    await waitForMail(b.email, "ご利用の停止について");

    // 14. 利用停止になったかなたは、ログインが切れる（設計判断 236）。入り直しても、利用停止の案内だけが出る。
    //     バッチの画面には今日の会話が出る
    await bPage.goto("/home");
    await expect(bPage).toHaveURL(/\/login\?/);
    await loginWithEmail(bPage, b.email);
    await bPage.goto("/home");
    await expect(bPage).toHaveURL(/\/unavailable$/);
    // 運営の概要には、設計書の「公開後に追う指標」が出る（数はほかのテストの分も入るので見ない）
    await operator.goto("/admin");
    await expect(operator.getByRole("heading", { name: "公開後に追う指標" })).toBeVisible();
    await expect(operator.getByText("マッチ数（直近7日）")).toBeVisible();
    await expect(operator.getByText("見る理由：マッチ後の質を見る")).toBeVisible();
    // 週ごとの推移（設計判断 91）：今週の行に、今日の本マッチングが入る
    await expect(operator.getByRole("heading", { name: "推移（直近8週）" })).toBeVisible();
    const trends = operator.getByRole("table");
    await expect(trends.getByRole("columnheader", { name: "メッセージの開始" })).toBeVisible();
    await expect(trends.getByRole("rowheader", { name: /（今週）/ })).toBeVisible();
    // 判定の偏り（設計判断 95）：今日の判定が、判定された側の性別・年代・地方ごとに入る（数はほかのテストの分も入る）
    await operator.goto("/admin/bias");
    await expect(operator.getByRole("heading", { level: 1, name: "判定の偏り" })).toBeVisible();
    await expect(operator.getByText(/全体：判定 \d+件/)).toBeVisible();
    await expect(operator.getByRole("heading", { name: "地方" })).toBeVisible();
    await expect(operator.getByRole("rowheader", { name: /^女性/ })).toBeVisible();
    // 同じ端末・通信元（設計判断 100）：手元の通信元（127.0.0.1）は残さないので、止めた紹介はない
    await operator.goto("/admin/shared-accounts");
    await expect(
      operator.getByRole("heading", { level: 1, name: "同じ端末・通信元" }),
    ).toBeVisible();
    await expect(operator.getByRole("heading", { name: /止めた紹介の特典/ })).toBeVisible();
    // 会話の不適切な内容（設計判断 101）：開発の会話エンジン（mock）は何も挙げない
    await operator.goto("/admin/conversation-flags");
    await expect(
      operator.getByRole("heading", { level: 1, name: "会話の不適切な内容" }),
    ).toBeVisible();
    await expect(operator.getByText("見つかった内容はありません。")).toBeVisible();
    await operator.goto("/admin/sessions");
    await expect(operator.getByText(/あおい × かなた|かなた × あおい/).first()).toBeVisible();
    // AI の費用の内訳（設計判断 98）：直近30日の費用・1会話あたり・利用中の人1人あたり
    const cost = operator.getByRole("region", { name: "直近30日の費用" });
    await expect(cost.getByText("1会話あたり")).toBeVisible();
    await expect(cost.getByText("利用中の人1人あたり")).toBeVisible();
    await snap(operator, "m3-11-admin-sessions");

    // 15. ブロックしたあおいの一覧からは、かなたが消える。女性のマイページ
    await page.goto("/proposals");
    await expect(page.getByRole("heading", { name: "お相手", exact: true })).toBeVisible();
    await expect(page.getByRole("link", { name: /かなた/ })).toHaveCount(0);
    await page.goto("/messages");
    await expect(page.getByRole("link", { name: /かなた/ })).toHaveCount(0);
    await page.goto("/mypage");
    await expect(page.getByRole("heading", { name: "あおい" })).toBeVisible();
    await expect(
      page.getByText("女性は、本マッチング後のメッセージも無料でご利用いただけます。"),
    ).toBeVisible();
    await snap(page, "m3-12-mypage");
    // 女性は料金プランのページでも「女性」の列で、申し込みのボタンは出ない
    await page.getByRole("link", { name: "料金プランを見る" }).click();
    const aPlan = page.getByRole("region", { name: /あなたのプラン/ });
    await expect(aPlan.getByText("女性", { exact: true })).toBeVisible();
    await expect(aPlan.getByRole("button")).toHaveCount(0);
    await snap(page, "m3-13-pricing-female");

    await operatorContext.close();
    await bContext.close();
  });
});

test.describe("会話の途中で見送る・通報を「問題なし」で閉じる", () => {
  let c: Member;
  let d: Member;

  test.beforeAll(async () => {
    await ensureOperator(OPERATOR_EMAIL);
    c = await prepareMember("みお", "1996-02-02", "female");
    d = await prepareMember("そうた", "1991-07-07", "male");
    await pauseLeftoverMembers([c.id, d.id]);
  });

  test.afterAll(async () => {
    await adminClient()
      .from("profiles")
      .update({ status: "paused" })
      .in("user_id", [c.id, d.id])
      .eq("status", "active");
  });

  test("会話の途中でも見送れて、見送っても会話は続く。お相手があとから「いいね」しても本マッチングにならず、通報を「問題なし」で閉じても利用停止にならない", async ({
    page,
    browser,
  }) => {
    test.setTimeout(240_000);
    // 1晩目：AIマッチングし、AIどうしが話し始める
    const report = runDailyBatch();
    expect(report.started_talks).toBeGreaterThanOrEqual(1);
    const session = await findSession(c.id, d.id);
    await stopAutoMatching([c.id, d.id]);
    await revealTalk(session.id);
    runNotifications();
    await waitForMail(c.email, "AIマッチングしました");

    // 1. みお：会話の途中で、いいねはまだできないが、見送るのはいつでもできる（本人らしさを選ぶまで送れない）
    await loginWithEmail(page, c.email);
    await page.goto("/proposals");
    await expect(
      page.getByRole("heading", { name: PROPOSAL_LIST_TEXT.sections.talking, exact: true }),
    ).toBeVisible();
    await page.getByRole("link", { name: /そうた/ }).click();
    await expect(page.getByRole("button", { name: "いいね", exact: true })).toBeDisabled();
    await page.getByRole("button", { name: "見送る", exact: true }).click();
    const sheet = page.getByRole("dialog", { name: "見送る前に" });
    await expect(sheet.getByRole("button", { name: "見送る" })).toBeDisabled();
    await choose(page, /あなたらしかったですか/, "2：あまり自分らしくない");
    await sheet.getByRole("button", { name: "見送る" }).click();
    await expect(page.getByText("このお相手は見送りました")).toBeVisible();

    // 本人らしさの評価が低いと、ホームで質問票の見直しを勧める（設計判断 92）。
    // 押すと、質問票の会話スタイルの段に移る
    await page.goto("/home");
    await expect(page.getByText("あなたのAIを、もっとあなたらしくしませんか？")).toBeVisible();
    await snap(page, "m3-17-review-questionnaire", { full: false });
    await page.getByRole("link", { name: "会話スタイルを見直す" }).click();
    await expect(page).toHaveURL(/\/onboarding\/profile\?step=tone$/);
    await expect(page.getByRole("heading", { name: "会話スタイル" })).toBeVisible();

    // 2. 2晩目：見送っても、AIどうしの会話は続く（見送ったことをお相手に悟られないため）。いいねできるようになる
    await nextNight(session.id);
    const second = runDailyBatch();
    expect(second.talks_to_continue).toBeGreaterThanOrEqual(1);
    expect(await findSession(c.id, d.id)).toMatchObject({ status: "talking", days_done: 2 });
    await revealTalk(session.id);
    await openLikes(session.id);

    // 3. そうた：あとから「いいね」しても、本マッチングにならない。
    //    見送られたことは伝えない（「返事を待っています」と出す。packages/shared の proposals.ts）
    const dContext = await browser.newContext({ ...devices["Pixel 7"] });
    const dPage = await dContext.newPage();
    await loginWithEmail(dPage, d.email);
    await dPage.goto("/proposals");
    await dPage.getByRole("link", { name: /みお/ }).click();
    await expect(
      dPage.getByRole("status").filter({ hasText: TALK_TEXT.progress(2, 3) }),
    ).toContainText(TALK_TEXT.likesOpenDuringTalk);
    await dPage.getByRole("button", { name: "いいね", exact: true }).click();
    await choose(dPage, /あなたらしかったですか/, "4：わりと自分らしい");
    await dPage.getByRole("button", { name: "いいねを送る" }).click();
    await expect(dPage.getByText("いいねしました！")).toBeVisible();
    await expect(dPage.getByText(TALK_TEXT.likedDuringTalk(c.name))).toBeVisible();
    await expect(dPage.getByText("このお相手は見送りました")).toHaveCount(0);
    const { count: matches } = await adminClient()
      .from("matches")
      .select("id", { count: "exact", head: true })
      .or(`and(user_a.eq.${c.id},user_b.eq.${d.id}),and(user_a.eq.${d.id},user_b.eq.${c.id})`);
    expect(matches).toBe(0);

    // 4. そうた：AIどうしの会話を報告する（AI が作った内容の報告。理由を選ぶまで送れない）
    const operatorMail = process.env.MAIL_OPERATOR_TO ?? "ops@sakini.local";
    await dPage.getByRole("button", { name: "AI の内容を報告する" }).last().click();
    await expect(dPage.getByRole("button", { name: "報告する", exact: true })).toBeDisabled();
    await choose(dPage, /AI の内容を報告する理由/, "不快・攻撃的な内容");
    await dPage.getByLabel("くわしい内容").fill("E2E テスト：AI の会話の報告です");
    await dPage.getByRole("button", { name: "報告する", exact: true }).click();
    await expect(
      dPage.getByText("報告を受け付けました。運営が確認し、AI の改善に使います。"),
    ).toBeVisible();
    await waitForMail(operatorMail, "AI の内容の報告がありました");

    // 5. そうたがみおを「18歳未満かもしれない」で通報する（ブロックはしない。くわしい内容は任意）。
    //    運営には至急のメールが届き、みおは対応まで日次バッチの対象から外れる（DB のテスト）
    await dPage.getByRole("button", { name: "通報する" }).click();
    await choose(dPage, /通報する理由/, "18歳未満かもしれない");
    await dPage.getByLabel(/この方をブロックする/).uncheck();
    await dPage.getByRole("button", { name: "通報する" }).click();
    await expect(dPage.getByText("通報を受け付けました。運営が内容を確認します。")).toBeVisible();
    await waitForMail(operatorMail, "18歳未満の疑いの通報がありました");

    // 6. 運営：18歳未満の疑いは一覧の先頭に「至急」で出る。確かめて「問題なし」で閉じる。
    //    みおは利用停止にならず、そのまま使える
    const operatorContext = await browser.newContext();
    const operator = await operatorContext.newPage();
    await loginAsOperator(operator);
    await operator.goto("/admin/reports");
    await expect(operator.getByText(/18歳未満の疑いの通報が \d+件あります/)).toBeVisible();
    await operator
      .getByRole("link", { name: /みおさんへの通報/ })
      .first()
      .click();
    await expect(operator.getByText("18歳未満の疑い（至急）")).toBeVisible();
    await snap(operator, "m3-16-admin-urgent-report");
    await operator.getByRole("button", { name: "問題なしとして閉じる" }).click();
    await expect(operator.getByText("問題なしとして閉じました")).toBeVisible();
    const admin = adminClient();
    const { data: closed } = await admin
      .from("reports")
      .select("status, resolved_at")
      .eq("reported_id", c.id)
      .single();
    expect(closed?.status).toBe("dismissed");
    expect(closed?.resolved_at).not.toBeNull();
    const { data: profile } = await admin
      .from("profiles")
      .select("status")
      .eq("user_id", c.id)
      .single();
    expect(profile?.status).toBe("active");
    await page.goto("/home");
    await expect(page).toHaveURL(/\/home$/);

    // 7. 運営：AI の内容の報告は、報告したときの内容と会話のページへのリンクを見て、対応済みにする
    await operator.goto("/admin/ai-reports");
    const aiReport = operator
      .getByRole("listitem")
      .filter({ hasText: "E2E テスト：AI の会話の報告です" })
      .first();
    await expect(aiReport.getByText("AIどうしの会話・不快・攻撃的な内容")).toBeVisible();
    await expect(aiReport.getByRole("link", { name: "この会話のページを見る" })).toBeVisible();
    await aiReport.getByRole("button", { name: "対応済みにする" }).click();
    await expect(aiReport.getByText("対応済み", { exact: true })).toBeVisible();
    const { data: aiReports } = await admin
      .from("ai_content_reports")
      .select("source, category, status, session_id, excerpt")
      .eq("reporter_id", d.id);
    expect(aiReports).toHaveLength(1);
    expect(aiReports?.[0]).toMatchObject({
      source: "conversation",
      category: "offensive",
      status: "resolved",
    });
    expect(aiReports?.[0]?.session_id).not.toBeNull();
    expect(aiReports?.[0]?.excerpt).toMatch(/^1\. \[[AB]\] /);

    await operatorContext.close();
    await dContext.close();
  });
});

test.describe("お相手の居住地は、近い人を優先するだけ（設計判断 146）", () => {
  test("しばらくAIマッチングがなくても地域を広げる案内は出さず、質問票では優先すると伝える", async ({
    page,
  }) => {
    const member = await prepareMember("れん", "1990-06-06", "male");
    const admin = adminClient();
    try {
      // 8日前にお相手探しの対象になり、お相手の居住地は東京都だけ。AIマッチングはまだない
      await admin
        .from("profiles")
        .update({ age_verified_at: daysAgo(8), questionnaire_completed_at: daysAgo(8) })
        .eq("user_id", member.id);
      const { error } = await admin.from("questionnaire_answers").insert({
        user_id: member.id,
        question_id: "partner_prefectures",
        answer: ["13"],
        updated_at: daysAgo(8),
      });
      if (error) throw error;

      // 居住地では候補から外さないので、地域を広げる案内は出さない
      await loginWithEmail(page, member.email);
      await page.goto("/home");
      await expect(page.getByRole("heading", { name: /今夜もAIがお相手を選びます/ })).toBeVisible();
      await expect(page.getByText("お相手の地域を広げてみませんか？")).toHaveCount(0);

      // 質問票の居住地の設問は、近い人を優先する意味だと伝える
      await page.goto("/onboarding/profile?step=partner-area");
      await expect(page.getByRole("heading", { name: "希望条件" })).toBeVisible();
      const partnerArea = page.getByRole("group", { name: /^お相手の居住地/ });
      await expect(partnerArea.getByRole("button", { name: "東京都だけ" })).toHaveAttribute(
        "aria-pressed",
        "true",
      );
      await expect(
        page.getByText(
          "ここに住んでいる人を優先して紹介します。遠くても、ほかの相性がよければ紹介します。",
        ),
      ).toBeVisible();
      await snap(page, "m3-15-partner-area", { full: false });
    } finally {
      await admin.from("profiles").update({ status: "paused" }).eq("user_id", member.id);
    }
  });
});

test.describe("本マッチングを終える（設計判断 81）", () => {
  test("終えるとお互いにメッセージを送れなくなり、お相手には終了とだけ出る（通報・ブロックにはならない）", async ({
    page,
    browser,
  }) => {
    const a = await prepareMember("ひなた", "1995-02-02", "female");
    const b = await prepareMember("れん", "1993-03-03", "male");
    const admin = adminClient();
    try {
      // 本マッチングが成立している（ここまでの流れは上のテストで確かめている）
      const { data: session, error: sessionError } = await admin
        .from("agent_sessions")
        .insert({
          user_a: a.id,
          user_b: b.id,
          engine_name: "mock",
          engine_version: "test",
          status: "done",
        })
        .select("id")
        .single();
      if (sessionError) throw sessionError;
      const { data: match, error: matchError } = await admin
        .from("matches")
        .insert({ user_a: a.id, user_b: b.id, session_id: session.id })
        .select("id")
        .single();
      if (matchError) throw matchError;

      // ひなた：メッセージを送ってから、メニューで本マッチングを終える（確かめてから）
      await loginWithEmail(page, a.email);
      await page.goto(`/messages/${match.id}`);
      const history = chatHistory(page);
      await page.getByLabel("メッセージを入力").fill("週末は美術館に行きました");
      await page.getByRole("button", { name: "送信" }).click();
      await expect(history.getByText("週末は美術館に行きました")).toBeVisible();
      await expectSent(page);
      await page.getByRole("button", { name: "メニュー" }).click();
      await page.getByRole("button", { name: END_MATCH_TEXT.action }).click();
      await expect(page.getByText(END_MATCH_TEXT.confirm("れん"))).toBeVisible();
      await page.getByRole("button", { name: END_MATCH_TEXT.submit, exact: true }).click();
      await expect(page.getByText(END_MATCH_TEXT.done)).toBeVisible();
      await expect(page.getByText("この本マッチングは終了しました")).toBeVisible();
      await expect(page.getByLabel("メッセージを入力")).toHaveCount(0);
      // これまでのメッセージは残る
      await expect(history.getByText("週末は美術館に行きました")).toBeVisible();

      // れん：終了とだけ出て、送れない。終える・ブロックは出ず、通報はできる
      const otherContext = await browser.newContext();
      const other = await otherContext.newPage();
      await loginWithEmail(other, b.email);
      await other.goto("/messages");
      await expect(other.getByRole("link", { name: /ひなた\s*終了/ })).toBeVisible();
      await other.goto(`/messages/${match.id}`);
      await expect(other.getByText("この本マッチングは終了しました")).toBeVisible();
      await expect(other.getByLabel("メッセージを入力")).toHaveCount(0);
      await expect(
        other.getByRole("button", { name: "有料会員になってメッセージする" }),
      ).toHaveCount(0);
      await other.getByRole("button", { name: "メニュー" }).click();
      await expect(other.getByRole("button", { name: "通報する" })).toBeVisible();
      await expect(other.getByRole("button", { name: END_MATCH_TEXT.action })).toHaveCount(0);
      await expect(other.getByRole("button", { name: "ブロックする" })).toHaveCount(0);
      // もう一度終えても、何も起きない（エラーにしない）
      const again = await other.request.post(`/api/matches/${match.id}/end`, { data: {} });
      expect(again.status()).toBe(200);
      await otherContext.close();

      // 通報にもブロックにもならない（運営には知らせない）
      const { count: reports } = await admin
        .from("reports")
        .select("id", { count: "exact", head: true })
        .or(`reporter_id.in.(${a.id},${b.id}),reported_id.in.(${a.id},${b.id})`);
      expect(reports).toBe(0);
      const { count: blocks } = await admin
        .from("blocks")
        .select("blocker_id", { count: "exact", head: true })
        .or(`blocker_id.in.(${a.id},${b.id}),blocked_id.in.(${a.id},${b.id})`);
      expect(blocks).toBe(0);
      const { data: ended } = await admin
        .from("matches")
        .select("status, closed_at")
        .eq("id", match.id)
        .single();
      expect(ended?.status).toBe("closed");
      expect(ended?.closed_at).not.toBeNull();
    } finally {
      // 後の実行の日次バッチに混ざらないよう、作った利用者を一時停止にする
      await admin.from("profiles").update({ status: "paused" }).in("user_id", [a.id, b.id]);
    }
  });
});
