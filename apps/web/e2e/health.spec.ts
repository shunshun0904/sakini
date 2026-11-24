import { expect, test } from "@playwright/test";

/** 死活監視の窓口（Sentry などの稼働監視から定期的に呼ぶ） */
test("死活監視の窓口は、DB に届くと ok を返す", async ({ request }) => {
  const response = await request.get("/api/health");
  expect(response.status()).toBe(200);
  expect(await response.json()).toEqual({ status: "ok" });
});

/** ロードバランサーの見張り（DB を見ずに、サーバーが動いているかだけを返す） */
test("ロードバランサーの見張りの窓口は、DB を見ずに ok を返す", async ({ request }) => {
  const response = await request.get("/api/health/live");
  expect(response.status()).toBe(200);
  expect(response.headers()["cache-control"] ?? "").not.toContain("max-age=31536000");
  expect(await response.json()).toEqual({ status: "ok" });
});
