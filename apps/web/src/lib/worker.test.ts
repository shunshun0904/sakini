import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

/**
 * 画面がワーカーを待つ秒数と、本番で間にある Service Connect が待つ秒数（Terraform）がずれない（設計判断 165）。
 * Service Connect が先に切ると、サンプル会話（20〜33秒）が毎回「AIの準備ができませんでした」になる。
 * worker.ts はサーバー専用のモジュールなので、ソースから読む
 */
const source = readFileSync(fileURLToPath(new URL("./worker.ts", import.meta.url)), "utf8");
const variables = readFileSync(
  fileURLToPath(new URL("../../../../infra/terraform/app/variables.tf", import.meta.url)),
  "utf8",
);

const webSeconds = Number(source.match(/export const WORKER_TIMEOUT_SECONDS = (\d+);/)?.[1]);
const block =
  variables.match(/variable "worker_request_timeout_seconds" \{[\s\S]*?\n\}/)?.[0] ?? "";
const serviceConnectSeconds = Number(block.match(/default\s*=\s*(\d+)/)?.[1]);
const lowerBound = Number(block.match(/var\.worker_request_timeout_seconds > (\d+)/)?.[1]);

describe("ワーカーを待つ時間（設計判断 165）", () => {
  it("画面と Terraform の値が読める", () => {
    expect(webSeconds).toBeGreaterThan(0);
    expect(serviceConnectSeconds).toBeGreaterThan(0);
  });

  it("画面は WORKER_TIMEOUT_SECONDS でワーカーを待つのをやめる", () => {
    expect(source).toContain("AbortSignal.timeout(WORKER_TIMEOUT_SECONDS * 1000)");
  });

  it("Service Connect は画面より長く待つ（打ち切りは画面に任せる）", () => {
    expect(serviceConnectSeconds).toBeGreaterThan(webSeconds);
  });

  it("Terraform は、画面が待つ秒数以下の値をはじく", () => {
    expect(lowerBound).toBe(webSeconds);
  });
});
