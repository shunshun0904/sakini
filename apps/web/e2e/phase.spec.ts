import { expect, test, type Page } from "@playwright/test";
import { PHASE_NOTICE_STORAGE_KEY } from "@sakini/shared";
import {
  adminClient,
  completeMember,
  ensureOperator,
  loginAsOperator,
  loginWithEmail,
  setServicePhase,
  uniqueEmail,
  waitForMail,
} from "./helpers";

/**
 * サービスの段階：事前登録（AIマッチングはまだ）→ 運営がβ版に切り替える（メールで知らせる）→ 全員無料。
 * 事前登録・β版の間は、右上の帯と最初に1回だけのお知らせで段階を伝える（設計判断 140）。
 * メッセージの権利（β版は全員）は supabase/tests/database/service_phase.test.sql で確かめている。
 */

const OPERATOR_EMAIL = "ops-e2e@example.com";
const PRELAUNCH_FREE = "事前登録とβ版の期間中は、すべての機能が無料です";
const BETA_FREE = "β版の期間中は、すべての機能が無料です";
/** β版を始める地域（設計判断 142） */
const METRO_START = "β版は首都圏（東京・神奈川・埼玉・千葉）から始めます。";

/** お知らせを見たときの段階（端末の localStorage。components/phase-notice.tsx） */
function seenPhase(page: Page): Promise<string | null> {
  return page.evaluate((key) => window.localStorage.getItem(key), PHASE_NOTICE_STORAGE_KEY);
}

/** SCREENSHOTS_DIR を付けて実行したときだけ、画面を撮る */
async function snap(page: Page, name: string): Promise<void> {
  const dir = process.env.SCREENSHOTS_DIR;
  if (dir) await page.screenshot({ path: `${dir}/${name}.png`, fullPage: true });
}

test.describe("サービスの段階", () => {
  test.afterAll(async () => {
    // ほかのテストは正式公開（料金あり）で流す
    await setServicePhase("live");
  });

  test("事前登録の間はβ版の公開を待ち、運営がβ版に切り替えるとメールで知らせて、全員がすべて無料になる", async ({
    page,
    browser,
  }) => {
    await setServicePhase("prelaunch");
    await ensureOperator(OPERATOR_EMAIL);
    const email = uniqueEmail("e2e-phase");
    const { data: created, error } = await adminClient().auth.admin.createUser({
      email,
      email_confirm: true,
    });
    if (error) throw error;
    await completeMember(created.user.id, "はると", "male");

    // 1. 未ログインのトップ：事前登録の案内。右上の帯と、最初に1回だけのお知らせ
    await page.goto("/");
    const ribbon = page.locator("[data-phase-ribbon]");
    await expect(ribbon).toHaveText("事前登録");
    const notice = page.getByRole("dialog", { name: "いまは事前登録の期間です" });
    await expect(notice).toContainText("β版の公開から、あなたのAIがお相手と話し始めます。");
    // β版は首都圏から（設計判断 142）
    await expect(notice).toContainText(METRO_START);
    await snap(page, "phase-00-notice-prelaunch");
    await notice.getByRole("button", { name: "わかりました" }).click();
    await expect(notice).toBeHidden();
    expect(await seenPhase(page)).toBe("prelaunch");
    // 帯がある画面では、狭い画面で上部の「ログイン」を帯の下から外す（右の端から、帯にかからない所まで離す）
    const loginLink = await page
      .getByRole("banner")
      .getByRole("link", { name: "ログイン" })
      .boundingBox();
    const viewportWidth = page.viewportSize()?.width ?? 0;
    expect(viewportWidth - ((loginLink?.x ?? 0) + (loginLink?.width ?? 0))).toBeGreaterThanOrEqual(
      44,
    );
    await expect(page.getByRole("link", { name: "無料で事前登録する" })).toBeVisible();
    await expect(page.getByRole("note", { name: PRELAUNCH_FREE })).toBeVisible();
    await snap(page, "phase-01-top-prelaunch");

    // 2. 事前登録の間のホーム：AIマッチングはβ版の公開から。待つ間にできることを案内する
    // （お知らせは見たので、ログインとホームでは出ない。帯は出る）
    await loginWithEmail(page, email);
    await page.goto("/home");
    await expect(ribbon).toHaveText("事前登録");
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(
      page.getByRole("heading", { level: 1, name: "事前登録ありがとうございます" }),
    ).toBeVisible();
    await expect(
      page.getByRole("heading", { name: "β版の公開から、あなたのAIがお相手と話し始めます" }),
    ).toBeVisible();
    // 居住地は東京都（首都圏）なので、β版の公開の日から始まる
    await expect(page.getByText(`${METRO_START}公開したら`)).toBeVisible();
    // 招待とシェアを前に出す（設計判断 143）：招待のカードをホームに置き、招待リンクをそのまま送れる
    await expect(
      page.getByRole("link", { name: /あなたのAIのサンプル会話をシェアする/ }),
    ).toBeVisible();
    const invite = page.getByRole("region", { name: "友だちを招待" });
    await expect(invite).toContainText("登録した人が集まった地域から、AIマッチングを始めます。");
    await expect(invite.getByText(/^[A-HJ-NP-Z2-9]{8}$/)).toBeVisible();
    await expect(invite.getByRole("button", { name: "友だちに送る" })).toBeVisible();
    await snap(page, "phase-02-home-prelaunch");

    // 3. 料金プラン：料金は「正式公開後」として見せ、申し込みは受け付けない
    await page.goto("/pricing");
    await expect(page.getByRole("note", { name: PRELAUNCH_FREE })).toBeVisible();
    await expect(page.getByRole("heading", { name: "正式公開後のプランの比較" })).toBeVisible();
    const myPlan = page.getByRole("region", { name: /あなたのプラン/ });
    await expect(myPlan).toContainText("事前登録");
    await expect(myPlan).toContainText("申し込みは正式公開の後に始まります");
    await expect(page.getByRole("button", { name: "有料会員になる" })).toHaveCount(0);
    await page.getByText("β版の期間中も、料金はかかりますか？").click();
    await expect(page.getByText(/正式公開で料金が始まるときは/)).toBeVisible();
    await snap(page, "phase-03-pricing-prelaunch");

    // 4. 運営者：β版に切り替え、登録している利用者にメールで知らせる
    const opsContext = await browser.newContext();
    // 別のブラウザなので、ログインの画面で事前登録のお知らせが出る。運営者は見たことにしておく
    await opsContext.addInitScript(([key, phase]) => window.localStorage.setItem(key, phase), [
      PHASE_NOTICE_STORAGE_KEY,
      "prelaunch",
    ] as const);
    const ops = await opsContext.newPage();
    await loginAsOperator(ops);
    await ops.goto("/admin/phase");
    await expect(ops.getByRole("heading", { level: 1, name: "サービスの段階" })).toBeVisible();
    await ops.getByRole("radio", { name: /β版（全員無料）/ }).check();
    await expect(
      ops.getByRole("checkbox", { name: /登録している利用者にメールで知らせる/ }),
    ).toBeChecked();
    await ops.getByRole("button", { name: "「β版（全員無料）」に切り替える" }).click();
    await expect(
      ops.getByText("「β版（全員無料）」に切り替えます。よろしいですか？"),
    ).toBeVisible();
    await snap(ops, "phase-04-admin-confirm");
    await ops.getByRole("button", { name: "切り替える", exact: true }).click();
    await expect(
      ops.getByText(/「β版（全員無料）」に切り替えました。\d+人にメールで知らせました。/),
    ).toBeVisible({ timeout: 60_000 });
    const mail = await waitForMail(email, "β版を公開しました");
    expect(mail.text).toContain("今夜から、あなたのAIがお相手のAIと話し始めます");
    expect(mail.text).toContain("すべての機能をどなたも無料");
    await opsContext.close();

    // 5. β版：有料会員でない男性も、申し込まずにメッセージまで無料
    await page.goto("/mypage");
    await expect(page.getByRole("note", { name: BETA_FREE })).toBeVisible();
    await expect(page.getByRole("button", { name: "有料会員になる" })).toHaveCount(0);
    await snap(page, "phase-05-mypage-beta");
    const checkout = await page.request.post("/api/billing/checkout", {
      data: { returnTo: "/mypage" },
    });
    expect(checkout.status()).toBe(409);
    await page.goto("/home");
    await expect(
      page.getByRole("heading", { level: 1, name: "今夜もAIがお相手と話します" }),
    ).toBeVisible();

    // 6. 段階が変わったので、β版のお知らせをもう一度1回だけ出す。帯は「β版」
    await expect(ribbon).toHaveText("β版");
    const betaNotice = page.getByRole("dialog", { name: "Sakini はβ版です" });
    await expect(betaNotice).toContainText("画面や機能が変わることがあります。");
    await snap(page, "phase-06-notice-beta");
    await betaNotice.getByRole("button", { name: "わかりました" }).click();
    await expect(betaNotice).toBeHidden();
    expect(await seenPhase(page)).toBe("beta");
    await page.reload();
    await expect(
      page.getByRole("heading", { level: 1, name: "今夜もAIがお相手と話します" }),
    ).toBeVisible();
    await expect(ribbon).toHaveText("β版");
    await expect(page.getByRole("dialog")).toHaveCount(0);
  });
});
