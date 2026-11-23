import { execFileSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { devices, expect, test, type Page } from "@playwright/test";
import { TERMS_VERSION } from "@sakini/shared";
import {
  adminClient,
  choose,
  ensureOperator,
  loginWithEmail,
  uniqueEmail,
  waitForMail,
} from "./helpers";

/**
 * M3：日次バッチ → 提案 → 双方の回答でマッチ成立 → メッセージ（Realtime）→ 通報とブロック → 運営の対応。
 * 年齢確認までの手続きは onboarding.spec.ts で確かめているので、ここでは DB に直接用意する。
 */

const OPERATOR_EMAIL = "ops-e2e@example.com";
const WORKER_DIR = fileURLToPath(new URL("../../worker", import.meta.url));

type Member = { id: string; email: string; name: string };

/** SCREENSHOTS_DIR を付けて実行したときだけ、主要画面のスクリーンショットを撮る */
async function snap(page: Page, name: string): Promise<void> {
  const dir = process.env.SCREENSHOTS_DIR;
  if (!dir) return;
  mkdirSync(dir, { recursive: true });
  await page.screenshot({ path: `${dir}/${name}.png`, fullPage: true });
}

async function prepareMember(name: string, birthDate: string): Promise<Member> {
  const admin = adminClient();
  const email = uniqueEmail("e2e-m3");
  const { data, error } = await admin.auth.admin.createUser({ email, email_confirm: true });
  if (error) throw error;
  const id = data.user.id;
  const now = new Date().toISOString();
  // 他のテストの利用者（女性・男性）と組にならないよう、性別は「その他」同士にする
  const { error: profileError } = await admin
    .from("profiles")
    .update({
      display_name: name,
      gender: "other",
      seeking_gender: "other",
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
      gender: "other",
      seeking_gender: "other",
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

test.describe("M3：日次バッチから提案・マッチ・メッセージ・通報まで", () => {
  let a: Member;
  let b: Member;

  test.beforeAll(async () => {
    await ensureOperator(OPERATOR_EMAIL);
    a = await prepareMember("あおい", "1994-05-10");
    b = await prepareMember("かなた", "1992-09-20");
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

  test("バッチの提案に双方が「会ってみたい」と答えるとメッセージでき、通報で運営が利用停止にできる", async ({
    page,
    browser,
  }) => {
    test.setTimeout(240_000);

    // 1. 日次バッチ：2人のエージェントが会話し、双方 OK なので提案が届く
    const report = runDailyBatch();
    expect(report.created_sessions).toBeGreaterThanOrEqual(1);
    expect(report.matched_pairs).toBeGreaterThanOrEqual(1);
    await waitForMail(a.email, "新しい提案が届きました");
    await waitForMail(b.email, "新しい提案が届きました");

    // 2. あおい：提案を読み、本人らしさを付けて「会ってみたい」
    await loginWithEmail(page, a.email);
    await page.goto("/home");
    const proposalLink = page.getByRole("link", { name: /相性がよさそうな方.*かなたさん/ });
    await expect(proposalLink).toBeVisible();
    await snap(page, "m3-01-home");
    await proposalLink.click();
    await expect(
      page.getByRole("heading", { name: "相性がよさそうな方が見つかりました" }),
    ).toBeVisible();
    await expect(page.getByText("かなたさん", { exact: true })).toBeVisible();
    await expect(
      page.getByRole("list", { name: "エージェント同士の会話" }).getByRole("listitem"),
    ).not.toHaveCount(0);
    await expect(page.getByText("「相性がよさそう」と思った理由")).toBeVisible();
    await snap(page, "m3-02-proposal");
    // 会話ログは最初の数件だけ見せ、残りは「続きを読む」で開く
    await page.getByText(/続きを読む（残り\d+件）/).click();
    await expect(
      page
        .getByRole("list", { name: "エージェント同士の会話の続き" })
        .getByRole("listitem")
        .first(),
    ).toBeVisible();
    // 上部の「回答する」で回答欄へ移る
    await page.getByRole("link", { name: "回答する" }).click();
    await expect(page).toHaveURL(/#respond$/);
    await page.getByRole("button", { name: "会ってみたい" }).click();
    await expect(page.getByText("先に、エージェントの本人らしさを選んでください。")).toBeVisible();
    await choose(page, /あなたらしかったですか/, "4：わりと自分らしい");
    await snap(page, "m3-03-answer");
    await page.getByRole("button", { name: "会ってみたい" }).click();
    await expect(page.getByText("「会ってみたい」と回答しました")).toBeVisible();

    // 3. かなた：別の端末で「会ってみたい」→ マッチ成立。先に答えたあおいにメールが届く
    const bContext = await browser.newContext({ ...devices["Pixel 7"] });
    const bPage = await bContext.newPage();
    await loginWithEmail(bPage, b.email);
    await bPage.goto("/home");
    await bPage.getByRole("link", { name: /相性がよさそうな方.*あおいさん/ }).click();
    await choose(bPage, /あなたらしかったですか/, "5：とても自分らしい");
    await bPage.getByRole("button", { name: "会ってみたい" }).click();
    await expect(bPage.getByText("マッチが成立しました")).toBeVisible();
    await snap(bPage, "m3-04-matched");
    await waitForMail(a.email, "マッチが成立しました");

    // 4. かなたがメッセージを送り、あおいの一覧に未読が出る
    await bPage.getByRole("link", { name: "メッセージを送る" }).click();
    await expect(bPage).toHaveURL(/\/messages\/[0-9a-f-]{36}$/);
    await bPage.getByLabel("メッセージを入力").fill("はじめまして、かなたです。");
    await bPage.getByRole("button", { name: "送信" }).click();
    await expect(bPage.getByText("はじめまして、かなたです。")).toBeVisible();

    // 画面上部の「メッセージ」に未読の数が出る
    await page.goto("/home");
    await expect(page.getByRole("link", { name: "メッセージ（未読1件）" })).toBeVisible();
    await page.goto("/messages");
    await expect(page.getByLabel("未読1件", { exact: true })).toBeVisible();
    await snap(page, "m3-05-messages");
    await page.getByRole("link", { name: /かなたさん/ }).click();
    await expect(page.getByText("はじめまして、かなたです。")).toBeVisible();
    // 開いて読むと、画面上部の未読は消える
    await expect(page.getByRole("link", { name: "メッセージ", exact: true })).toBeVisible();

    // 5. あおいの返信は、開いたままのかなたの画面に Realtime で届く
    await page.getByLabel("メッセージを入力").fill("あおいです。よろしくお願いします！");
    await page.getByRole("button", { name: "送信" }).click();
    await expect(bPage.getByText("あおいです。よろしくお願いします！")).toBeVisible();
    await snap(bPage, "m3-06-chat");

    // 6. あおいが通報（同時にブロック）→ マッチは終了し、運営にメールが届く
    await page.getByRole("button", { name: "通報する" }).click();
    await page.getByLabel(/通報する理由/).fill("E2E テスト：不適切な発言がありました");
    await page.getByRole("button", { name: "通報する" }).click();
    await expect(page.getByText("通報を受け付け、ブロックしました。")).toBeVisible();
    await waitForMail(process.env.MAIL_OPERATOR_TO ?? "ops@sakini.local", "通報がありました");
    await page.reload();
    await expect(page.getByText("このマッチは終了しました")).toBeVisible();
    await bPage.reload();
    await expect(bPage.getByText("このマッチは終了しました")).toBeVisible();
    await expect(bPage.getByLabel("メッセージを入力")).toHaveCount(0);

    // 7. 運営：通報に付いたマッチのメッセージを確かめ、かなたを利用停止にする
    const operatorContext = await browser.newContext();
    const operator = await operatorContext.newPage();
    await loginWithEmail(operator, OPERATOR_EMAIL);
    await operator.goto("/admin/reports");
    await operator
      .getByRole("link", { name: /かなたさんへの通報/ })
      .first()
      .click();
    await expect(operator.getByText(b.id)).toBeVisible();
    await expect(operator.getByText("あおいです。よろしくお願いします！")).toBeVisible();
    await snap(operator, "m3-07-admin-report");
    await operator.getByRole("button", { name: "利用停止にする" }).click();
    await operator.getByRole("button", { name: "利用停止にして対応済みにする" }).click();
    await expect(operator.getByText("対応済み", { exact: true })).toBeVisible();
    await waitForMail(b.email, "ご利用の停止について");

    // 8. 利用停止になったかなたは使えなくなる。バッチの画面には今日の会話が出る
    await bPage.goto("/home");
    await expect(bPage).toHaveURL(/\/unavailable$/);
    await operator.goto("/admin/sessions");
    await expect(operator.getByText(/あおい × かなた|かなた × あおい/).first()).toBeVisible();
    await snap(operator, "m3-08-admin-sessions");

    await operatorContext.close();
    await bContext.close();
  });
});
