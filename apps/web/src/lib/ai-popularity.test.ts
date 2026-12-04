import { describe, expect, it } from "vitest";
import {
  formatGap,
  formatRate,
  GAP_LIST_LIMIT,
  gapSide,
  parsePopularityPeriod,
  type PopularityRow,
  summarizePopularity,
} from "./ai-popularity";

function row(
  userId: string,
  ai: [enjoyed: number, talkers: number],
  person: [liked: number, decided: number],
): PopularityRow {
  return {
    user_id: userId,
    display_name: null,
    ai_talkers: ai[1],
    ai_enjoyed: ai[0],
    ai_decided: 0,
    ai_liked: 0,
    received_decided: person[1],
    received_liked: person[0],
    picked: 0,
    matches: 0,
    matches_continued: 0,
    likeness_avg: null,
  };
}

describe("AIのモテと本人のモテ：期間", () => {
  it("30・90・180日だけを受け付け、それ以外は90日にする", () => {
    expect(parsePopularityPeriod("30")).toBe(30);
    expect(parsePopularityPeriod("180")).toBe(180);
    expect(parsePopularityPeriod("7")).toBe(90);
    expect(parsePopularityPeriod("90.5")).toBe(90);
    expect(parsePopularityPeriod(undefined)).toBe(90);
    expect(parsePopularityPeriod(["30"])).toBe(90);
  });
});

describe("AIのモテと本人のモテ：2つの軸と差", () => {
  const rows = [
    row("a", [4, 4], [1, 5]), // AI 100%・本人 20%
    row("b", [1, 3], [8, 10]), // AI 33%・本人 80%
    row("c", [2, 5], [2, 5]), // AI 40%・本人 40%
    row("d", [2, 2], [3, 6]), // 話した人が3人に足りない（本人のモテだけ）
    row("e", [3, 3], [2, 4]), // 返事が5件に足りない（AIのモテだけ）
  ];
  const summary = summarizePopularity(rows);

  it("両方の軸を出せる人だけを点にし、片方だけの人を数える", () => {
    expect(summary.people).toBe(5);
    expect(summary.points.map((p) => p.row.user_id)).toEqual(["a", "b", "c"]);
    expect(summary.aiOnly).toBe(1);
    expect(summary.personOnly).toBe(1);
  });

  it("平均は、両方の軸を出せる人の割合の平均（1人1票）", () => {
    expect(summary.aiMean).toBeCloseTo((1 + 1 / 3 + 0.4) / 3, 6);
    expect(summary.personMean).toBeCloseTo((0.2 + 0.8 + 0.4) / 3, 6);
  });

  it("差は（AI − 平均）−（本人 − 平均）で、0.2 以上なら AI、−0.2 以下なら本人のほうが高い", () => {
    const [a, b, c] = summary.points;
    expect(a!.gap).toBeCloseTo(0.68889, 4);
    expect(a!.side).toBe("ai");
    expect(b!.gap).toBeCloseTo(-0.57778, 4);
    expect(b!.side).toBe("person");
    expect(c!.gap).toBeCloseTo(-0.11111, 4);
    expect(c!.side).toBe("even");
    expect(summary.aiHigher.map((p) => p.row.user_id)).toEqual(["a"]);
    expect(summary.personHigher.map((p) => p.row.user_id)).toEqual(["b"]);
  });

  it("差のしきい値ちょうど（割り算の端数を含む）は、差の大きい人に入れる", () => {
    expect(gapSide(0.2)).toBe("ai");
    expect(gapSide(0.7 - 0.5)).toBe("ai"); // 0.19999999999999996
    expect(gapSide(-0.2)).toBe("person");
    expect(gapSide(0.1999)).toBe("even");
    expect(gapSide(-0.1999)).toBe("even");
  });

  it("両方の軸を出せる人がいなければ、平均は null で点もない", () => {
    const empty = summarizePopularity([row("d", [2, 2], [3, 6])]);
    expect(empty.points).toEqual([]);
    expect(empty.aiMean).toBeNull();
    expect(empty.personMean).toBeNull();
    expect(empty.personOnly).toBe(1);
  });
});

describe("AIのモテと本人のモテ：差の大きい人の表", () => {
  // AI だけ高い人と本人だけ高い人を25人ずつ（平均はどちらも50%、差は ±1）
  const rows = [
    ...Array.from({ length: 25 }, (_, i) =>
      row(`ai-${String(i).padStart(2, "0")}`, [3 + (i % 3), 3 + (i % 3)], [0, 5]),
    ),
    ...Array.from({ length: 25 }, (_, i) =>
      row(`person-${String(i).padStart(2, "0")}`, [0, 3], [5, 5]),
    ),
  ];
  const summary = summarizePopularity(rows);

  it(`向きごとに ${GAP_LIST_LIMIT} 人まで出し、人数はすべてを数える`, () => {
    expect(summary.aiHigher).toHaveLength(GAP_LIST_LIMIT);
    expect(summary.personHigher).toHaveLength(GAP_LIST_LIMIT);
    expect(summary.aiHigherCount).toBe(25);
    expect(summary.personHigherCount).toBe(25);
  });

  it("同じ差なら、話した人と返事の多い人を先にし、最後は ID の順", () => {
    const first = summary.aiHigher.slice(0, 3).map((p) => p.row.user_id);
    // 話した人が5人（i % 3 === 2）の人が先
    expect(first).toEqual(["ai-02", "ai-05", "ai-08"]);
    expect(summary.personHigher[0]!.row.user_id).toBe("person-00");
  });
});

describe("AIのモテと本人のモテ：数の見せ方", () => {
  it("割合は整数の%、差はポイントに符号を付ける", () => {
    expect(formatRate(0.456)).toBe("46%");
    expect(formatRate(null)).toBe("－");
    expect(formatGap(0.25)).toBe("+25");
    expect(formatGap(-0.084)).toBe("−8");
    expect(formatGap(0.004)).toBe("0");
  });
});
