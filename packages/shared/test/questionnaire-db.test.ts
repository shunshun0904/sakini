import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { ALL_QUESTIONS, DAILY_QUESTIONS } from "../src";

/**
 * 文章の設問の字数は、DB の関数 private.valid_questionnaire_answer にも書いてある（設計判断 237）。
 * 定義だけを変えると、画面で通った答えを DB が断るので、ずれを見つける
 */
const dir = new URL("../../../supabase/migrations/", import.meta.url);
const latest = readdirSync(dir)
  .sort()
  .map((name) => readFileSync(new URL(name, dir), "utf8"))
  .filter((sql) => /function private\.valid_questionnaire_answer\(/.test(sql))
  .at(-1);

describe("質問票の回答の DB の制約", () => {
  const texts = ALL_QUESTIONS.filter((q) => q.type === "text" && q.id !== "display_name");

  it("文章の設問と字数が、定義と DB で同じ", () => {
    const inDb = [...(latest ?? "").matchAll(/when '([a-z_]+)' then (\d+)/g)].map((m) => [
      m[1],
      Number(m[2]),
    ]);
    expect(Object.fromEntries(inDb)).toEqual(
      Object.fromEntries(texts.map((q) => [q.id, q.type === "text" ? q.maxLength : 0])),
    );
  });

  it("選択肢の値は、DB が通す形（半角の小文字・数字・_ の32文字まで）", () => {
    for (const q of [...ALL_QUESTIONS, ...DAILY_QUESTIONS]) {
      expect(q.id).toMatch(/^[a-z][a-z0-9_]{0,63}$/);
      if (q.type !== "single" && q.type !== "multi") continue;
      for (const o of q.options) expect(o.value).toMatch(/^[a-z0-9_]{1,32}$/);
    }
  });
});
