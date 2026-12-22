import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  PREFECTURES,
  QUESTIONNAIRE,
  QUESTIONNAIRE_VERSION,
  TERMS_VERSION,
  neighborPrefectures,
  regionOf,
} from "../src";

/**
 * 挙動テスト用の架空の利用者（設計判断 139）を DB の中で作るときの定義。
 * マイグレーションの private.test_agent_definitions() に、質問票・都道府県・となり・地方・規約の版を
 * 書き出してある。ここの定義と同じかを確かめる（ずれていると架空の利用者の回答が今の質問票と合わない）。
 *   書き出し直し：UPDATE_TEST_AGENTS_EXPORT=1 pnpm --filter @sakini/shared exec vitest run test/test-agents.test.ts
 *   ただし本番に当てたマイグレーションは書き換えず、新しいマイグレーションで関数を作り直して、target をそれにする
 *   （いまは 20261222170000_test_agent_terms_version_5.sql。設計判断 249 で規約の版を上げたため）
 */
const target = fileURLToPath(
  new URL(
    "../../../supabase/migrations/20261222170000_test_agent_terms_version_5.sql",
    import.meta.url,
  ),
);
/**
 * 画面の説明の文（description・help）は比べない。架空の利用者を作る関数は、設問の id・種類・選択肢・ラベルだけを
 * 読み、説明の文を使わないため（説明を短くするたびに DB を作り直さなくてよいように。設計判断 256）
 */
function withoutHelpTexts(json: string): unknown {
  return JSON.parse(json, (key: string, value: unknown) =>
    key === "description" || key === "help" ? undefined : value,
  );
}

const BLOCK = /(\$definitions\$\n)([\s\S]*?)(\n\$definitions\$)/;

function definitions() {
  return {
    terms_version: TERMS_VERSION,
    questionnaire: { version: QUESTIONNAIRE_VERSION, steps: QUESTIONNAIRE },
    prefectures: Object.fromEntries(PREFECTURES.map((p) => [p.code, p.name])),
    neighbors: Object.fromEntries(PREFECTURES.map((p) => [p.code, neighborPrefectures(p.code)])),
    regions: Object.fromEntries(PREFECTURES.map((p) => [p.code, regionOf(p.code)?.codes ?? []])),
  };
}

describe("架空の利用者の定義", () => {
  it("マイグレーションの定義が、今の質問票（説明の文を除く）・都道府県・規約の版と同じ", () => {
    const sql = readFileSync(target, "utf8");
    const json = JSON.stringify(definitions(), null, 2);
    if (process.env.UPDATE_TEST_AGENTS_EXPORT === "1") {
      writeFileSync(
        target,
        sql.replace(BLOCK, (_, a: string, __, c: string) => a + json + c),
      );
    }
    const match = BLOCK.exec(readFileSync(target, "utf8"));
    expect(withoutHelpTexts(match?.[2] ?? "null")).toEqual(withoutHelpTexts(json));
  });

  it("どの都道府県にも地方がある", () => {
    for (const p of PREFECTURES) expect(regionOf(p.code)?.codes).toContain(p.code);
  });
});
