import { expect, test } from "@playwright/test";
import { BLOCK_LIST_TEXT, DISCOVER_TEXT, SAFETY_TEXT } from "@sakini/shared";
import { adminClient, completeMember, findUserId, loginWithEmail, uniqueEmail } from "./helpers";

/**
 * さがす（設計判断 122・123）の API：一覧（本人の状態での出し分け・ぼかした写真・選んだ印）、お相手を選ぶ
 * （無料は1日3人・使い切ったらログインボーナス・同じ人は1回・一覧にいない人は選べない）、選んだお相手の一覧、
 * 設定の「さがすに出る」。一覧の候補は毎晩のバッチが作るので、ここでは DB に直接入れる
 */

/** このテストで作った利用者。後の日次バッチ（matching.spec.ts）の候補に混ざらないよう、終わったら一時停止にする */
const createdIds: string[] = [];

test.afterEach(async () => {
  if (createdIds.length === 0) return;
  const ids = createdIds.splice(0);
  const admin = adminClient();
  await admin.from("picks").delete().in("picker_id", ids);
  await admin.from("discover_lists").delete().in("user_id", ids);
  await admin.from("discover_bonuses").delete().in("user_id", ids);
  // さがすからの非表示・ブロック・通報（設計判断 181）
  await admin.from("discover_hides").delete().in("user_id", ids);
  await admin.from("blocks").delete().in("blocker_id", ids);
  await admin.from("reports").delete().in("reporter_id", ids);
  await admin
    .from("profiles")
    .update({ status: "paused" })
    .in("user_id", ids)
    .eq("status", "active");
});

async function member(prefix: string, name: string, gender: "female" | "male"): Promise<string> {
  const email = uniqueEmail(prefix);
  const admin = adminClient();
  const { data, error } = await admin.auth.admin.createUser({ email, email_confirm: true });
  if (error) throw error;
  createdIds.push(data.user.id);
  await completeMember(data.user.id, name, gender);
  return data.user.id;
}

test("さがすの API：一覧・お相手を選ぶ・選んだお相手・さがすに出る", async ({ page, request }) => {
  const anonymous = await request.get("/api/discover");
  expect(anonymous.status()).toBe(401);

  const email = uniqueEmail("discover");
  await loginWithEmail(page, email);
  const me = await findUserId(email);
  createdIds.push(me);
  await completeMember(me, "はると", "male");
  const yui = await member("discover-yui", "ゆい", "female");
  const mio = await member("discover-mio", "みお", "female");
  const rio = await member("discover-rio", "りお", "female");
  const ena = await member("discover-ena", "えな", "female");
  const outside = await member("discover-outside", "そら", "female");
  const admin = adminClient();

  // 一覧の候補がまだない（今夜のバッチで作る）
  const preparing = await page.request.get("/api/discover");
  expect(preparing.status()).toBe(200);
  expect(await preparing.json()).toEqual({
    state: "preparing",
    items: [],
    nextPage: null,
    dailyPicks: 3,
    picksLeft: 3,
    bonusPicks: 0,
    maxBonusPicks: 7,
  });

  // 毎晩のバッチが作る候補（相性の高い順に、ゆい・みお・りお・えな）
  const { error: listError } = await admin.from("discover_lists").insert({
    user_id: me,
    candidate_ids: [yui, mio, rio, ena],
    computed_on: new Date().toISOString().slice(0, 10),
  });
  if (listError) throw listError;

  const ready = await page.request.get("/api/discover");
  expect(ready.status()).toBe(200);
  const body = await ready.json();
  expect(body.state).toBe("ready");
  expect(body.items.map((item: { userId: string }) => item.userId)).toEqual([yui, mio, rio, ena]);
  expect(body.items[0]).toMatchObject({
    displayName: "ゆい",
    age: expect.any(Number),
    prefecture: "東京都",
    intro: "ゆいさんの代わりに話すAIです。",
    interests: ["旅行"],
    picked: false,
  });
  // 写真は、その場で作った、ぼかした写し（data URL）だけ。元の写真の URL は返さない
  expect(body.items[0].photo).toMatch(/^data:image\/jpeg;base64,/);
  expect(body.items[0].photo.length).toBeLessThan(4096);
  expect(JSON.stringify(body)).not.toContain("/storage/");
  const { data: photo } = await admin.from("photos").select("id").eq("user_id", yui).single();
  const { data: preview } = await admin
    .from("photo_previews")
    .select("data_url")
    .eq("photo_id", photo!.id)
    .single();
  expect(preview?.data_url).toBe(body.items[0].photo);

  // 絞り込み（居住地）と、正しくない問い合わせ
  const filtered = await page.request.get("/api/discover?prefecture=27");
  expect((await filtered.json()).items).toEqual([]);
  const invalid = await page.request.get("/api/discover?minAge=10");
  expect(invalid.status()).toBe(400);
  expect((await invalid.json()).error.code).toBe("validation_error");

  // 一覧にいない人は選べない
  const notListed = await page.request.post("/api/picks", { data: { targetId: outside } });
  expect(notListed.status()).toBe(404);

  // 選ぶ：無料は1日3人
  const picked = await page.request.post("/api/picks", { data: { targetId: yui } });
  expect(picked.status()).toBe(200);
  expect(await picked.json()).toMatchObject({
    pickId: expect.any(String),
    picksLeft: 2,
    bonusPicks: 0,
  });
  const again = await page.request.post("/api/picks", { data: { targetId: yui } });
  expect(again.status()).toBe(409);
  for (const [target, left] of [
    [mio, 1],
    [rio, 0],
  ] as const) {
    const res = await page.request.post("/api/picks", { data: { targetId: target } });
    expect(await res.json()).toMatchObject({ picksLeft: left, bonusPicks: 0 });
  }
  const overLimit = await page.request.post("/api/picks", { data: { targetId: ena } });
  expect(overLimit.status()).toBe(412);
  expect((await overLimit.json()).error.message).toContain("0時");

  // ログインボーナス：その日に初めて開くと1人分たまり（2回目はたまらない）、今日の分を使い切ったあとに使える
  const bonus = await page.request.post("/api/discover/bonus");
  expect(bonus.status()).toBe(200);
  expect(await bonus.json()).toEqual({ granted: true, bonusPicks: 1, maxBonusPicks: 7 });
  const bonusAgain = await page.request.post("/api/discover/bonus");
  expect(await bonusAgain.json()).toEqual({ granted: false, bonusPicks: 1, maxBonusPicks: 7 });
  const withBonus = await page.request.post("/api/picks", { data: { targetId: ena } });
  expect(withBonus.status()).toBe(200);
  expect(await withBonus.json()).toMatchObject({ picksLeft: 0, bonusPicks: 0 });

  const afterPick = await (await page.request.get("/api/discover")).json();
  expect(afterPick).toMatchObject({ picksLeft: 0, bonusPicks: 0, maxBonusPicks: 7 });
  expect(afterPick.items[0]).toMatchObject({ userId: yui, picked: true });

  // 選んだお相手（新しい順）
  const picks = await (await page.request.get("/api/picks")).json();
  expect(picks.items.map((item: { displayName: string }) => item.displayName)).toEqual([
    "えな",
    "りお",
    "みお",
    "ゆい",
  ]);
  expect(picks.items[3]).toMatchObject({
    displayName: "ゆい",
    prefecture: "東京都",
    status: "queued",
    proposalId: null,
    photo: body.items[0].photo,
  });

  // さがすに出るのをやめると、自分もさがすを使えない（見る人は見られる）
  const off = await page.request.patch("/api/settings", { data: { discoverable: false } });
  expect(off.status()).toBe(200);
  expect(await off.json()).toMatchObject({ discoverable: false });
  expect((await (await page.request.get("/api/discover")).json()).state).toBe("not_listed");
  const blocked = await page.request.post("/api/picks", { data: { targetId: mio } });
  expect(blocked.status()).toBe(403);

  const on = await page.request.patch("/api/settings", { data: { discoverable: true } });
  expect(await on.json()).toMatchObject({ discoverable: true });

  // お休み中は使えない
  await page.request.patch("/api/settings", { data: { agentPaused: true } });
  expect((await (await page.request.get("/api/discover")).json()).state).toBe("paused");
});

test("さがすの画面：ホームでログインボーナスがたまり、一覧から選ぶと AI が話す予定と出て、選んだお相手に並ぶ", async ({
  page,
}) => {
  const email = uniqueEmail("discover-ui");
  await loginWithEmail(page, email);
  const me = await findUserId(email);
  createdIds.push(me);
  await completeMember(me, "そうた", "male");
  const hina = await member("discover-hina", "ひな", "female");

  // その日に初めてホームを開くと、ログインボーナスがたまる（設計判断 123）
  await page.goto("/home");
  await expect(
    page.getByText(
      "ログインボーナス：さがすで選べる人数が1人分たまりました（いま1人分。7人分まで）",
    ),
  ).toBeVisible();
  await expect(page.getByRole("link", { name: "さがすを開く" })).toBeVisible();

  // 一覧の候補がまだない（下のタブから開ける）
  await page
    .getByRole("navigation", { name: "メイン" })
    .getByRole("link", { name: "さがす" })
    .click();
  await expect(page).toHaveURL(/\/discover$/);
  await expect(page.getByText("一覧はまだありません。")).toBeVisible();

  const { error } = await adminClient()
    .from("discover_lists")
    .insert({
      user_id: me,
      candidate_ids: [hina],
      computed_on: new Date().toISOString().slice(0, 10),
    });
  if (error) throw error;
  await page.reload();

  const card = page.getByRole("article", { name: "ひな" });
  await expect(card).toBeVisible();
  await expect(card.getByText("東京都")).toBeVisible();
  await expect(card.getByText("ひなさんの代わりに話すAIです。")).toBeVisible();
  // 写真は、ぼかした写し（data URL）だけ
  await expect(card.locator("img")).toHaveAttribute("src", /^data:image\/jpeg;base64,/);
  await expect(page.getByText("今日あと3人選べます")).toBeVisible();
  await expect(page.getByText("ログインボーナス：あと1人分（7人分までたまります）")).toBeVisible();

  // 選ぶ：確かめてから選ぶ。選ぶと、AI が話す予定と出て、今日の残りが減る
  await card.getByRole("button", { name: "この人と話してもらう" }).click();
  await expect(
    card.getByText("ひなさんと、毎晩のAIの会話で、あなたのAIが話します。"),
  ).toBeVisible();
  await card.getByRole("button", { name: "選ぶ", exact: true }).click();
  await expect(card.getByText("AIが話す予定です")).toBeVisible();
  await expect(page.getByText("今日あと2人選べます")).toBeVisible();
  const picks = page.getByRole("region", { name: "選んだお相手" });
  await expect(picks.getByText("ひな")).toBeVisible();
  await expect(picks.getByText("AIが話す予定です")).toBeVisible();

  // 設定で「さがすに出る」をオフにすると、さがすを使えない
  await page.goto("/settings");
  const toggle = page.getByRole("switch", { name: /さがすに出る/ });
  await expect(toggle).toBeChecked();
  // 保存が終わってから画面を移る（押した直後は表示だけが先に変わる）
  await Promise.all([
    page.waitForResponse(
      (response) =>
        response.url().endsWith("/api/settings") &&
        response.request().method() === "PATCH" &&
        response.ok(),
    ),
    toggle.uncheck(),
  ]);
  await expect(toggle).not.toBeChecked();
  await page.goto("/discover");
  await expect(page.getByText("「さがすに出る」がオフになっています。")).toBeVisible();
  await expect(page.getByRole("link", { name: "設定を開く" })).toBeVisible();
});

test("さがすの非表示とブロック：カードから非表示にして元に戻す・ブロックし、設定で解除して一覧に戻す（設計判断 181）", async ({
  page,
  request,
}) => {
  // ログインしていなければ使えない
  expect((await request.get("/api/blocks")).status()).toBe(401);
  expect((await request.get("/api/discover/hidden")).status()).toBe(401);

  const email = uniqueEmail("discover-block");
  await loginWithEmail(page, email);
  const me = await findUserId(email);
  createdIds.push(me);
  await completeMember(me, "けんと", "male");
  const hina = await member("discover-block-hina", "ひな", "female");
  const mio = await member("discover-block-mio", "みお", "female");
  const outside = await member("discover-block-outside", "そら", "female");

  const { error } = await adminClient()
    .from("discover_lists")
    .insert({
      user_id: me,
      candidate_ids: [hina, mio],
      computed_on: new Date().toISOString().slice(0, 10),
    });
  if (error) throw error;

  // 一覧にいない人は非表示にできない。正しくない相手は見つからない扱い
  const notListed = await page.request.post("/api/discover/hidden", {
    data: { userId: outside },
  });
  expect(notListed.status()).toBe(404);
  expect((await page.request.delete("/api/blocks/not-a-uuid")).status()).toBe(404);

  await page.goto("/discover");
  const hinaCard = page.getByRole("article", { name: "ひな" });
  const mioCard = page.getByRole("article", { name: "みお" });
  await expect(hinaCard).toBeVisible();

  // 非表示にする：すぐ畳み、元に戻せる
  await hinaCard.getByRole("button", { name: DISCOVER_TEXT.hide }).click();
  await expect(hinaCard.getByText(DISCOVER_TEXT.hidden("ひな"))).toBeVisible();
  await hinaCard.getByRole("button", { name: DISCOVER_TEXT.undoHide }).click();
  await expect(hinaCard.getByRole("button", { name: DISCOVER_TEXT.pick })).toBeVisible();
  await hinaCard.getByRole("button", { name: DISCOVER_TEXT.hide }).click();
  await expect(hinaCard.getByText(DISCOVER_TEXT.hidden("ひな"))).toBeVisible();

  // ブロックする：さがすの文言で確かめる
  await mioCard.getByRole("button", { name: SAFETY_TEXT.block }).click();
  await expect(mioCard.getByText(SAFETY_TEXT.blockConfirm.discover("みお"))).toBeVisible();
  await mioCard.getByRole("button", { name: SAFETY_TEXT.block }).click();
  await expect(mioCard.getByText(DISCOVER_TEXT.blocked("みお"))).toBeVisible();

  // 読み直すと、非表示にした人とブロックした人は一覧に出ない
  await page.reload();
  await expect(page.getByText(DISCOVER_TEXT.empty)).toBeVisible();
  await expect(hinaCard).toHaveCount(0);
  await expect(mioCard).toHaveCount(0);
  const blocks = await (await page.request.get("/api/blocks")).json();
  expect(blocks.items).toEqual([
    { userId: mio, displayName: "みお", createdAt: expect.any(String) },
  ]);
  const hides = await (await page.request.get("/api/discover/hidden")).json();
  expect(hides.items).toEqual([
    { userId: hina, displayName: "ひな", createdAt: expect.any(String) },
  ]);

  // 設定から「ブロック・非表示にした人」を開き、ブロックを解除し、非表示を戻す
  await page.goto("/settings");
  await page.getByRole("link", { name: new RegExp(BLOCK_LIST_TEXT.title) }).click();
  await expect(page).toHaveURL(/\/settings\/blocks$/);
  await expect(page.getByRole("heading", { name: BLOCK_LIST_TEXT.title, level: 1 })).toBeVisible();

  const blockList = page.getByRole("region", { name: BLOCK_LIST_TEXT.blocksTitle });
  const hideList = page.getByRole("region", { name: BLOCK_LIST_TEXT.hidesTitle });
  await expect(blockList.getByText("みお")).toBeVisible();
  await expect(hideList.getByText("ひな")).toBeVisible();

  await blockList.getByRole("button", { name: BLOCK_LIST_TEXT.unblock }).click();
  await expect(blockList.getByText(BLOCK_LIST_TEXT.unblockConfirm("みお"))).toBeVisible();
  await blockList.getByRole("button", { name: BLOCK_LIST_TEXT.unblock }).click();
  await expect(page.getByText(BLOCK_LIST_TEXT.unblocked("みお"))).toBeVisible();
  await expect(blockList.getByText(BLOCK_LIST_TEXT.blocksEmpty)).toBeVisible();

  await hideList.getByRole("button", { name: BLOCK_LIST_TEXT.unhide }).click();
  await expect(page.getByText(BLOCK_LIST_TEXT.unhidden("ひな"))).toBeVisible();
  await expect(hideList.getByText(BLOCK_LIST_TEXT.hidesEmpty)).toBeVisible();

  // さがすの一覧に戻る
  await page.goto("/discover");
  await expect(hinaCard).toBeVisible();
  await expect(mioCard).toBeVisible();
});
