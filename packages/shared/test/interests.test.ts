import { describe, expect, it } from "vitest";
import { interestLabels, toReasons } from "../src/interests";

describe("趣味のラベルと理由", () => {
  it("趣味の値を表示名にし、知らない値は出さない", () => {
    expect(interestLabels(["travel", "unknown-value"])).toEqual(["旅行"]);
    expect(interestLabels(null)).toEqual([]);
    expect(interestLabels(undefined)).toEqual([]);
  });

  it("理由は文字列だけを取り出す（jsonb が配列でなければ空）", () => {
    expect(toReasons(["話が弾んだ", 3, null, "休日の過ごし方が近い"])).toEqual([
      "話が弾んだ",
      "休日の過ごし方が近い",
    ]);
    expect(toReasons({ reason: "x" })).toEqual([]);
    expect(toReasons(null)).toEqual([]);
  });
});
