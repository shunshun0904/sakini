import { expect, test, type Page } from "@playwright/test";
import {
  addPhoto,
  adminClient,
  completeMember,
  findUserId,
  loginWithEmail,
  uniqueEmail,
} from "./helpers";

/**
 * 読み込み中の枠（設計判断 239）。サーバーの返事が遅くても、押した直後に、これから開く画面の形の枠と、
 * 選んだタブの印が出る。お相手のカードを押したときは、同じ写真をすぐ大きく出す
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

/** 画面の中身の返事だけを遅らせる（先読みはそのまま）。返す関数で解く */
async function holdPages(page: Page): Promise<() => Promise<void>> {
  let release = () => {};
  const released = new Promise<void>((resolve) => (release = resolve));
  await page.route(
    (url) => url.searchParams.has("_rsc"),
    async (route) => {
      if (!route.request().headers()["next-router-prefetch"]) await released;
      await route.continue();
    },
  );
  return async () => {
    release();
    await page.unrouteAll({ behavior: "wait" });
  };
}

test("返事を待つ間、開く画面の形の枠を出し、お相手の写真はそのまま広げる", async ({ page }) => {
  const admin = adminClient();
  const email = uniqueEmail("loading");
  await loginWithEmail(page, email);
  const me = await findUserId(email);
  createdIds.push(me);
  await completeMember(me, "りん", "female");

  const { data: created, error } = await admin.auth.admin.createUser({
    email: uniqueEmail("loading-m"),
    email_confirm: true,
  });
  if (error) throw error;
  const him = created.user.id;
  createdIds.push(him);
  await completeMember(him, "そう", "male");
  await addPhoto(him, "approved");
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
  const { data: proposal, error: proposalError } = await admin
    .from("proposals")
    .insert({
      session_id: session.id,
      user_id: me,
      counterpart_id: him,
      status: "pending",
      expires_at: new Date(Date.now() + 2 * 24 * 60 * 60 * 1000).toISOString(),
    })
    .select("id")
    .single();
  if (proposalError) throw proposalError;

  await page.goto("/home", { waitUntil: "networkidle" });
  const tabs = page.getByRole("navigation", { name: "メイン" });
  const frame = page.locator("[data-app-loading]");
  await expect(frame).toHaveCount(0);

  // タブ：返事が来る前に、選んだタブの印と、お相手の画面の枠が出る
  let release = await holdPages(page);
  await tabs.getByRole("link", { name: "お相手" }).click();
  await expect(frame).toHaveAttribute("data-app-loading", "proposals", { timeout: 1_000 });
  await expect(frame.getByRole("status")).toHaveText("読み込んでいます");
  await expect(tabs.getByRole("link", { name: "お相手" })).toHaveAttribute("aria-current", "page");
  await release();
  await expect(page.getByRole("heading", { level: 1, name: "お相手" })).toBeVisible();
  await expect(frame).toHaveCount(0);

  // カード：一覧の写真が、プロフィールの枠にそのまま出る
  const card = page.locator(`a[href="/proposals/${proposal.id}"]`);
  const cardPhoto = await card.locator("img").first().getAttribute("src");
  expect(cardPhoto).toBeTruthy();
  await page.waitForLoadState("networkidle");
  release = await holdPages(page);
  await card.click();
  await expect(frame).toHaveAttribute("data-app-loading", "proposal", { timeout: 1_000 });
  await expect(frame.locator("img")).toHaveAttribute("src", cardPhoto!);
  await release();
  await expect(page.getByRole("heading", { level: 1, name: /そう/ })).toBeVisible();
  await expect(frame).toHaveCount(0);
});
