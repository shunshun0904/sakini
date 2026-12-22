import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { DAILY_QUESTIONS, QUESTIONNAIRE, QUESTIONNAIRE_VERSION } from "../src";

/**
 * 質問票の定義を Python ワーカーへ JSON で渡す（定義の正は TypeScript 側）。
 *   更新：pnpm --filter @sakini/shared export:questionnaire
 * ずれているとこのテストが失敗する。
 */
const target = fileURLToPath(
  new URL("../../../apps/worker/src/sakini_worker/persona/questionnaire.json", import.meta.url),
);

describe("質問票の JSON 書き出し", () => {
  it("ワーカー用の questionnaire.json が最新", () => {
    const json = `${JSON.stringify({ version: QUESTIONNAIRE_VERSION, steps: QUESTIONNAIRE, daily: DAILY_QUESTIONS }, null, 2)}\n`;
    if (process.env.UPDATE_QUESTIONNAIRE_EXPORT === "1") writeFileSync(target, json);
    expect(readFileSync(target, "utf8")).toBe(json);
  });
});
