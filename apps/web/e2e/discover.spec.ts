import { expect, test } from "@playwright/test";
import { adminClient, completeMember, findUserId, loginWithEmail, uniqueEmail } from "./helpers";

/**
 * さがす（設計判断 122）の API：一覧（本人の状態での出し分け・ぼかした写真・選んだ印）、お相手を選ぶ
 * （1日1人まで・同じ人は1回・一覧にいない人は選べない）、選んだお相手の一覧、設定の「さがすに出る」。
 * 一覧の候補は毎晩のバッチが作るので、ここでは DB に直接入れる。画面は別の PR で足す
 */

/** このテストで作った利用者。後の日次バッチ（matching.spec.ts）の候補に混ざらないよう、終わったら一時停止にする */
const createdIds: string[] = [];

test.afterEach(async () => {
  if (createdIds.length === 0) return;
  const ids = createdIds.splice(0);
  const admin = adminClient();
  await admin.from("picks").delete().in("picker_id", ids);
  await admin.from("discover_lists").delete().in("user_id", ids);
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
  const outside = await member("discover-outside", "そら", "female");
  const admin = adminClient();

  // 一覧の候補がまだない（今夜のバッチで作る）
  const preparing = await page.request.get("/api/discover");
  expect(preparing.status()).toBe(200);
  expect(await preparing.json()).toEqual({
    state: "preparing",
    items: [],
    nextPage: null,
    dailyPicks: 1,
    picksLeft: 1,
  });

  // 毎晩のバッチが作る候補（相性の高い順に、ゆい・みお）
  const { error: listError } = await admin.from("discover_lists").insert({
    user_id: me,
    candidate_ids: [yui, mio],
    computed_on: new Date().toISOString().slice(0, 10),
  });
  if (listError) throw listError;

  const ready = await page.request.get("/api/discover");
  expect(ready.status()).toBe(200);
  const body = await ready.json();
  expect(body.state).toBe("ready");
  expect(body.items.map((item: { userId: string }) => item.userId)).toEqual([yui, mio]);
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

  // 選ぶ：無料は1日1人
  const picked = await page.request.post("/api/picks", { data: { targetId: yui } });
  expect(picked.status()).toBe(200);
  expect(await picked.json()).toMatchObject({ pickId: expect.any(String), picksLeft: 0 });
  const again = await page.request.post("/api/picks", { data: { targetId: yui } });
  expect(again.status()).toBe(409);
  const overLimit = await page.request.post("/api/picks", { data: { targetId: mio } });
  expect(overLimit.status()).toBe(412);
  expect((await overLimit.json()).error.message).toContain("0時");

  const afterPick = await (await page.request.get("/api/discover")).json();
  expect(afterPick.picksLeft).toBe(0);
  expect(afterPick.items[0]).toMatchObject({ userId: yui, picked: true });

  const picks = await (await page.request.get("/api/picks")).json();
  expect(picks.items).toEqual([
    expect.objectContaining({
      displayName: "ゆい",
      prefecture: "東京都",
      status: "queued",
      proposalId: null,
      photo: body.items[0].photo,
    }),
  ]);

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

test("さがすの画面：一覧から選ぶと、AI が話す予定と出て、選んだお相手に並ぶ", async ({ page }) => {
  const email = uniqueEmail("discover-ui");
  await loginWithEmail(page, email);
  const me = await findUserId(email);
  createdIds.push(me);
  await completeMember(me, "そうた", "male");
  const hina = await member("discover-hina", "ひな", "female");

  // 一覧の候補がまだない（下のタブから開ける）
  await page.goto("/home");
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
  await expect(page.getByText("今日あと1人選べます")).toBeVisible();

  // 選ぶ：確かめてから選ぶ。選ぶと、AI が話す予定と出て、今日はもう選べない
  await card.getByRole("button", { name: "この人と話してもらう" }).click();
  await expect(
    card.getByText("ひなさんと、毎晩のAIの会話で、あなたのAIが話します。"),
  ).toBeVisible();
  await card.getByRole("button", { name: "選ぶ", exact: true }).click();
  await expect(card.getByText("AIが話す予定です")).toBeVisible();
  await expect(page.getByText("今日選べる人数に達しました。")).toBeVisible();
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
