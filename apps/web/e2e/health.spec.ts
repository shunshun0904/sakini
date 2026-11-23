import { expect, test } from "@playwright/test";

/** 死活監視の窓口（Sentry や Google Cloud の稼働監視から定期的に呼ぶ） */
test("死活監視の窓口は、DB に届くと ok を返す", async ({ request }) => {
  const response = await request.get("/api/health");
  expect(response.status()).toBe(200);
  expect(await response.json()).toEqual({ status: "ok" });
});
