import { createECDH } from "node:crypto";
import { existsSync } from "node:fs";
import { defineConfig, devices } from "@playwright/test";

// E2E はローカルの Supabase（pnpm db:start）と .env.local を前提にする
if (existsSync(".env.local")) process.loadEnvFile(".env.local");

/** iPhone への通知（設計判断 252）を画面に出すための、その場限りの鍵（E2E では送らない） */
const vapid = createECDH("prime256v1");
vapid.generateKeys();
const vapidKey = Buffer.from(vapid.getPrivateKey("hex").padStart(64, "0"), "hex").toString(
  "base64url",
);

const baseURL = process.env.E2E_BASE_URL ?? "http://localhost:3000";

export default defineConfig({
  testDir: "./e2e",
  globalSetup: "./e2e/global-setup.ts",
  fullyParallel: false,
  workers: 1, // 提供エリアなど共有の設定を変えるテストがあるため直列に流す
  timeout: 90_000,
  expect: { timeout: 15_000 },
  reporter: [["list"]],
  use: {
    baseURL,
    locale: "ja-JP",
    timezoneId: "Asia/Tokyo",
    trace: "off",
    // 失敗したときだけ画面を残す（CI では test-results を artifact に残す）
    screenshot: "only-on-failure",
    ...devices["Pixel 7"],
    // 動きを減らす設定で流す（画面の切り替えや浮かび上がりを待たない）。動きは motion.spec.ts で確かめる
    reducedMotion: "reduce",
    // 明暗：既定は明るい画面。E2E_COLOR_SCHEME=dark でダークモードのスクリーンショットも撮れる
    colorScheme: process.env.E2E_COLOR_SCHEME === "dark" ? "dark" : "light",
  },
  webServer: [
    {
      command: "pnpm start",
      url: `${baseURL}/`,
      reuseExistingServer: true,
      env: { VAPID_PRIVATE_KEY: vapidKey },
      timeout: 120_000,
    },
    {
      command: "uv run uvicorn sakini_worker.api:app --port 8000",
      cwd: "../worker",
      url: "http://127.0.0.1:8000/healthz",
      reuseExistingServer: true,
      timeout: 120_000,
    },
  ],
});
