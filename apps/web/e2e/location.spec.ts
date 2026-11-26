import { expect, test } from "@playwright/test";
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
