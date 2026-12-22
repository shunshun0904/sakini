import { expect, test, type Browser } from "@playwright/test";
import { adminClient, completeMember, findUserId, loginWithEmail, uniqueEmail } from "./helpers";

/**
 * 位置情報（設計判断 118。docs/location.md）の API：同意してから使い始め、マスの番号だけを受け取り、
 * 距離の条件を選べ、やめると行ごと消える。正確な緯度・経度は受け付けない
 */

/** このテストで作った利用者。後の日次バッチ（matching.spec.ts）の候補に混ざらないよう、終わったら一時停止にする */
const createdIds: string[] = [];

test.afterEach(async () => {
  if (createdIds.length === 0) return;
  await adminClient()
    .from("profiles")
    .update({ status: "paused" })
    .in("user_id", createdIds.splice(0))
    .eq("status", "active");
});

const TOKYO = { lat: 1784, lng: 5590 };
const YOKOHAMA = { lat: 1773, lng: 5584 };

test("位置情報の API：同意してから使い始め、マスの番号だけを保存し、やめると消える", async ({
  page,
  request,
}) => {
  const anonymous = await request.put("/api/location", { data: { cell: TOKYO, agreed: true } });
  expect(anonymous.status()).toBe(401);

  const email = uniqueEmail("location");
  await loginWithEmail(page, email);
  const userId = await findUserId(email);
  createdIds.push(userId);

  // 登録の手続きが済むまでは使えない
  const early = await page.request.put("/api/location", { data: { cell: TOKYO, agreed: true } });
  expect(early.status()).toBe(412);

  await completeMember(userId, "ゆい", "female");
  const admin = adminClient();

  const before = await page.request.get("/api/location");
  expect(await before.json()).toEqual({ enabled: false, maxDistanceKm: null, updatedAt: null });

  // 同意がなければ始めない
  const noConsent = await page.request.put("/api/location", { data: { cell: TOKYO } });
  expect(noConsent.status()).toBe(412);
  expect((await noConsent.json()).error.code).toBe("precondition_failed");

  // 正確な緯度・経度が付いていたら受け付けない（マスの番号だけ）
  for (const data of [
    { cell: TOKYO, agreed: true, latitude: 35.681236, longitude: 139.767125 },
    { cell: { ...TOKYO, latitude: 35.681236 }, agreed: true },
    { cell: { lat: 1784.06, lng: 5590.68 }, agreed: true },
    { cell: { lat: 4000, lng: 5590 }, agreed: true },
  ]) {
    const rejected = await page.request.put("/api/location", { data });
    expect(rejected.status()).toBe(400);
    expect((await rejected.json()).error.code).toBe("validation_error");
  }

  // 別のサイトからは使えない
  const crossSite = await page.request.put("/api/location", {
    data: { cell: TOKYO, agreed: true },
    headers: { Origin: "https://evil.example" },
  });
  expect(crossSite.status()).toBe(403);

  // 距離の条件は、使い始めてから
  const tooEarly = await page.request.patch("/api/location", { data: { maxDistanceKm: 30 } });
  expect(tooEarly.status()).toBe(412);

  const started = await page.request.put("/api/location", { data: { cell: TOKYO, agreed: true } });
  expect(started.status()).toBe(200);
  const startedBody = await started.json();
  expect(startedBody).toMatchObject({ enabled: true, maxDistanceKm: null });

  const { data: saved } = await admin
    .from("user_locations")
    .select("cell_lat, cell_lng, max_distance_km, consented_at, updated_at")
    .eq("user_id", userId)
    .single();
  expect(saved).toMatchObject({ cell_lat: TOKYO.lat, cell_lng: TOKYO.lng, max_distance_km: null });
  expect(saved?.consented_at).toBeTruthy();
  const consentedAt = saved?.consented_at;

  // 更新では同意は要らず、同意した日時は変わらない
  const moved = await page.request.put("/api/location", { data: { cell: YOKOHAMA } });
  expect(moved.status()).toBe(200);
  const { data: afterMove } = await admin
    .from("user_locations")
    .select("cell_lat, cell_lng, consented_at")
    .eq("user_id", userId)
    .single();
  expect(afterMove).toEqual({
    cell_lat: YOKOHAMA.lat,
    cell_lng: YOKOHAMA.lng,
    consented_at: consentedAt,
  });

  // 距離の条件
  const badCondition = await page.request.patch("/api/location", { data: { maxDistanceKm: 20 } });
  expect(badCondition.status()).toBe(400);
  const condition = await page.request.patch("/api/location", { data: { maxDistanceKm: 30 } });
  expect(condition.status()).toBe(200);
  expect(await condition.json()).toMatchObject({ enabled: true, maxDistanceKm: 30 });
  const status = await (await page.request.get("/api/location")).json();
  expect(status).toMatchObject({ enabled: true, maxDistanceKm: 30 });
  // 本人にも、場所（マス）は返さない
  expect(JSON.stringify(status)).not.toContain(String(YOKOHAMA.lat));

  // やめると、場所と条件が行ごと消える
  const stopped = await page.request.delete("/api/location");
  expect(stopped.status()).toBe(200);
  expect(await stopped.json()).toEqual({ enabled: false, maxDistanceKm: null, updatedAt: null });
  const { count } = await admin
    .from("user_locations")
    .select("user_id", { count: "exact", head: true })
    .eq("user_id", userId);
  expect(count).toBe(0);

  // やめたあとにまた使うときは、もう一度同意が要る
  const again = await page.request.put("/api/location", { data: { cell: TOKYO } });
  expect(again.status()).toBe(412);
});

/** ブラウザの位置情報を固定し、許可した状態のページ（Playwright のまね） */
async function pageAt(browser: Browser, latitude: number, longitude: number) {
  const context = await browser.newContext({
    geolocation: { latitude, longitude },
    permissions: ["geolocation"],
  });
  return { context, page: await context.newPage() };
}

test("設定の位置情報：説明を読んで同意すると、おおよその場所で始まり、提案に距離の目安が出て、やめると消える", async ({
  browser,
}) => {
  const admin = adminClient();
  // 東京駅にいる女性
  const { context, page } = await pageAt(browser, 35.681236, 139.767125);
  const email = uniqueEmail("location-ui");
  await loginWithEmail(page, email);
  const userId = await findUserId(email);
  createdIds.push(userId);
  await completeMember(userId, "ゆい", "female");

  const settings = await page.goto("/settings");
  // 位置情報は、このサイトの画面だけに許している
  expect(settings?.headers()["permissions-policy"]).toContain("geolocation=(self)");
  await expect(page.getByRole("heading", { name: "位置情報（おおよその場所）" })).toBeVisible();

  // 既定はオフ。押すと、使う前の説明が出る（まだ場所は取らない）
  await page.getByRole("button", { name: "位置情報を使う", exact: true }).click();
  await expect(page.getByText("位置情報を使う前に")).toBeVisible();
  await expect(page.getByText("約2km四方に丸めた、おおよその場所だけ。")).toBeVisible();
  const { count: before } = await admin
    .from("user_locations")
    .select("user_id", { count: "exact", head: true })
    .eq("user_id", userId);
  expect(before).toBe(0);

  await page.getByRole("button", { name: "同意して位置情報を使う" }).click();
  await expect(page.getByText("位置情報を使っています")).toBeVisible();
  // 東京駅のマス（正確な場所ではなく、約2km四方のマスの番号）だけが保存される
  const { data: saved } = await admin
    .from("user_locations")
    .select("cell_lat, cell_lng, max_distance_km")
    .eq("user_id", userId)
    .single();
  expect(saved).toEqual({ cell_lat: TOKYO.lat, cell_lng: TOKYO.lng, max_distance_km: null });

  // 距離の条件を選ぶ
  await page.getByRole("radio", { name: "30km以内" }).check();
  await expect
    .poll(async () => {
      const { data } = await admin
        .from("user_locations")
        .select("max_distance_km")
        .eq("user_id", userId)
        .single();
      return data?.max_distance_km;
    })
    .toBe(30);

  // 横浜駅のマスにいる男性と AIマッチングすると、提案に距離の目安が出る
  const partnerEmail = uniqueEmail("location-partner");
  const { data: created, error: createError } = await admin.auth.admin.createUser({
    email: partnerEmail,
    email_confirm: true,
  });
  if (createError) throw createError;
  const partnerId = created.user.id;
  createdIds.push(partnerId);
  await completeMember(partnerId, "そうた", "male");
  await admin
    .from("user_locations")
    .insert({ user_id: partnerId, cell_lat: YOKOHAMA.lat, cell_lng: YOKOHAMA.lng });
  const { error: sessionError } = await admin.rpc("create_agent_sessions", {
    p_rows: [
      {
        user_a: userId,
        user_b: partnerId,
        engine_name: "mock",
        engine_version: "0.1.0",
        run_date: new Date().toISOString().slice(0, 10),
      },
    ],
  });
  if (sessionError) throw sessionError;
  const { data: session } = await admin
    .from("agent_sessions")
    .select("id")
    .eq("user_a", userId)
    .eq("user_b", partnerId)
    .single();
  const { error: completeError } = await admin.rpc("complete_agent_session", {
    p_session_id: session!.id,
    p_messages: [],
    p_judgments: [
      { side: "a", decision: "ok", score: 0.8, reasons: [] },
      { side: "b", decision: "ok", score: 0.8, reasons: [] },
    ],
    p_token_usage: {},
    p_create_proposals: true,
    p_ttl_hours: 72,
  });
  if (completeError) throw completeError;

  await page.goto("/proposals");
  await expect(page.getByText("東京都・30km以内")).toBeVisible();
  await page
    .getByRole("link", { name: /そうた/ })
    .first()
    .click();
  await expect(page.getByText("東京都・あなたから30km以内")).toBeVisible();

  // ホームを開くと、12時間より古い場所を新しくする（許可が出ているときだけ。画面には何も出ない）
  await admin
    .from("user_locations")
    .update({ updated_at: new Date(Date.now() - 13 * 60 * 60 * 1000).toISOString() })
    .eq("user_id", userId);
  await context.setGeolocation({ latitude: 35.465833, longitude: 139.6225 }); // 横浜駅
  await page.goto("/home");
  await expect
    .poll(async () => {
      const { data } = await admin
        .from("user_locations")
        .select("cell_lat, cell_lng")
        .eq("user_id", userId)
        .single();
      return data;
    })
    .toEqual({ cell_lat: YOKOHAMA.lat, cell_lng: YOKOHAMA.lng });

  // やめると、場所と条件がすぐに消える
  await page.goto("/settings");
  await page.getByRole("button", { name: "位置情報を使うのをやめる" }).click();
  await expect(page.getByRole("button", { name: "位置情報を使う", exact: true })).toBeVisible();
  await expect
    .poll(async () => {
      const { count } = await admin
        .from("user_locations")
        .select("user_id", { count: "exact", head: true })
        .eq("user_id", userId);
      return count;
    })
    .toBe(0);
  // 過去の提案に出していた距離の目安も、両者の分とも消える
  const { data: bands } = await admin
    .from("proposals")
    .select("distance_band")
    .or(`user_id.eq.${userId},counterpart_id.eq.${userId}`);
  expect(bands?.length).toBe(2);
  expect(bands?.every((p) => p.distance_band === null)).toBe(true);

  await context.close();
});
