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
 * 画面の重さを見張る（設計判断 240）。上限は、CI で測ったいまの重さに2割ほどの余裕を足した値
 * （CI の headless shell は、画面の少し下の画像と、見えているリンクの先読みも数える。手元の Chromium では少なめに出る）。
 * 超えたら、まず足したもの（画像・部品・ライブラリ）を軽くできないかを見る。要る重さなら、理由を書いて上限を上げる
 */
type Weight = { script: number; image: number; total: number; requests: number };

/** キャッシュのない状態で開き、通信で受け取った大きさ（圧縮したままの KB）を種類ごとに足す */
async function weigh(page: Page, path: string): Promise<Weight> {
  const client = await page.context().newCDPSession(page);
  await client.send("Network.enable");
  await client.send("Network.setCacheDisabled", { cacheDisabled: true });
  const types = new Map<string, string>();
  const bytes = { script: 0, image: 0, total: 0 };
  let requests = 0;
  client.on("Network.responseReceived", (event) => {
    // data: の画像（顔写真の写しなど）は画面の HTML に入っているので、二重に数えない
    if (!event.response.url.startsWith("data:")) types.set(event.requestId, event.type);
  });
  client.on("Network.loadingFinished", (event) => {
    const type = types.get(event.requestId);
    if (!type) return;
    requests += 1;
    bytes.total += event.encodedDataLength;
    if (type === "Script") bytes.script += event.encodedDataLength;
    if (type === "Image") bytes.image += event.encodedDataLength;
  });
  await page.goto(path, { waitUntil: "networkidle" });
  await client.detach();
  const kb = (value: number) => Math.round(value / 1024);
  const weight = {
    script: kb(bytes.script),
    image: kb(bytes.image),
    total: kb(bytes.total),
    requests,
  };
  test
    .info()
    .annotations.push({ type: "weight", description: `${path} ${JSON.stringify(weight)}` });
  console.log(`[weight] ${path} ${JSON.stringify(weight)}`);
  return weight;
}

function expectWithin(actual: Weight, limit: Weight) {
  for (const key of ["script", "image", "total", "requests"] as const) {
    expect.soft(actual[key], `${key} が上限を超えた`).toBeLessThanOrEqual(limit[key]);
  }
}

for (const [path, limit] of [
  ["/", { script: 330, image: 160, total: 1200, requests: 80 }],
  ["/login", { script: 410, image: 100, total: 900, requests: 69 }],
] as const) {
  test(`${path} の重さが上限に収まる`, async ({ page }) => {
    expectWithin(await weigh(page, path), limit);
  });
}

test("ログイン後の画面の重さが上限に収まり、同じ写真を読み直さない", async ({ page }) => {
  const admin = adminClient();
  const email = uniqueEmail("weight");
  await loginWithEmail(page, email);
  const me = await findUserId(email);
  await completeMember(me, "りん", "female");
  const { data: created, error } = await admin.auth.admin.createUser({
    email: uniqueEmail("weight-partner"),
    email_confirm: true,
  });
  if (error) throw error;
  const him = created.user.id;
  await completeMember(him, "そう", "male");
  await addPhoto(him, "approved");
  try {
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
    const { error: proposalError } = await admin.from("proposals").insert({
      session_id: session.id,
      user_id: me,
      counterpart_id: him,
      status: "pending",
      expires_at: new Date(Date.now() + 2 * 24 * 60 * 60 * 1000).toISOString(),
    });
    if (proposalError) throw proposalError;

    expectWithin(await weigh(page, "/home"), {
      script: 440,
      image: 100,
      total: 970,
      requests: 74,
    });
    expectWithin(await weigh(page, "/proposals"), {
      script: 410,
      image: 100,
      total: 850,
      requests: 60,
    });

    // ホームとお相手で、同じ写真の URL を使い回す（毎回変わると、ブラウザのキャッシュが効かない）
    const photo = page.locator('img[src*="/photos/"]').first();
    const onProposals = await photo.getAttribute("src");
    await page.goto("/home");
    expect(await photo.getAttribute("src")).toBe(onProposals);
  } finally {
    await admin.from("profiles").update({ status: "paused" }).in("user_id", [me, him]);
  }
});
