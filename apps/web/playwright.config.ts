import { existsSync } from "node:fs";
import { defineConfig, devices } from "@playwright/test";

// E2E はローカルの Supabase（pnpm db:start）と .env.local を前提にする
if (existsSync(".env.local")) process.loadEnvFile(".env.local");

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
  },
  webServer: [
    {
      command: "pnpm start",
      url: `${baseURL}/`,
      reuseExistingServer: true,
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
