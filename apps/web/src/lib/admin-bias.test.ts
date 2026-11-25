import { describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@sakini/shared";
import { BIAS_MIN_JUDGED, biasTables, loadBiasRows, type BiasRow } from "./admin-bias";

function row(overrides: Partial<BiasRow>): BiasRow {
  return {
    gender: "female",
    age_band: "25-29",
    prefecture: "13",
    judged: 0,
    judged_ok: 0,
    score_sum: 0,
    members: 0,
    proposals: 0,
    ...overrides,
  };
}

describe("判定と紹介の偏り（設計判断 95）", () => {
  const rows = [
    // 女性・東京：判定 40件のうち OK 30（75%）。利用中 10人に紹介 20
    row({ judged: 40, judged_ok: 30, score_sum: 28, members: 10, proposals: 20 }),
    // 男性・大阪：判定 40件のうち OK 10（25%）。利用中 10人に紹介 5
    row({
      gender: "male",
      age_band: "30-34",
      prefecture: "27",
      judged: 40,
      judged_ok: 10,
      score_sum: 18,
      members: 10,
      proposals: 5,
    }),
    // 性別・生年月日・居住地が未設定（判定は少ない）
    row({
      gender: "unknown",
      age_band: "unknown",
      prefecture: "unknown",
      judged: 2,
      judged_ok: 1,
      score_sum: 1,
    }),
  ];
  const { overall, tables } = biasTables(rows);

  it("全体の OK の割合・点数の平均・1人あたりの紹介を出す", () => {
    expect(overall.judged).toBe(82);
    expect(overall.okRate).toBeCloseTo(41 / 82);
    expect(overall.avgScore).toBeCloseTo(47 / 82);
    expect(overall.perMember).toBeCloseTo(25 / 20);
  });

  it("性別・年代・地方ごとにまとめ、決まった順に並べ、未設定は最後に出す", () => {
    expect(tables.map((t) => t.dimension)).toEqual(["性別", "年代", "地方"]);
    const [gender, age, region] = tables;
    expect(gender?.groups.map((g) => [g.label, g.judged])).toEqual([
      ["女性", 40],
      ["男性", 40],
      ["その他", 0],
      ["未設定", 2],
    ]);
    expect(age?.groups.find((g) => g.label === "30〜34歳")?.judged).toBe(40);
    expect(region?.groups.find((g) => g.label === "関東")?.proposals).toBe(20);
    expect(region?.groups.find((g) => g.label === "近畿")?.perMember).toBeCloseTo(0.5);
    expect(region?.groups.at(-1)?.label).toBe("未設定");
  });

  it(`判定が${BIAS_MIN_JUDGED}件以上あり、OK の割合が全体と10ポイント以上違う組だけを目立たせる`, () => {
    const gender = tables[0]?.groups ?? [];
    expect(gender.find((g) => g.label === "女性")?.flagged).toBe(true);
    expect(gender.find((g) => g.label === "男性")?.flagged).toBe(true);
    // 判定が少ない組は、差が大きくても目立たせない
    expect(gender.find((g) => g.label === "未設定")?.flagged).toBe(false);
    expect(gender.find((g) => g.label === "その他")?.okRate).toBeNull();
  });
});

describe("loadBiasRows", () => {
  it("1000行を超える組も、並びを決めてページに分けて全部読む（Data API は1000行で打ち切る）", async () => {
    const all = Array.from({ length: 1344 }, (_, i) => ({ prefecture: String(i) }));
    const ranges: [number, number][] = [];
    const orders: string[] = [];
    const admin = {
      rpc: () => {
        const builder = {
          order: (column: string) => {
            orders.push(column);
            return builder;
          },
          range: async (from: number, to: number) => {
            ranges.push([from, to]);
            return { data: all.slice(from, Math.min(to + 1, from + 1000)), error: null };
          },
        };
        return builder;
      },
    } as unknown as SupabaseClient<Database>;
    const rows = await loadBiasRows(admin, 30);
    expect(rows).toHaveLength(1344);
    expect(ranges).toEqual([
      [0, 999],
      [1000, 1999],
    ]);
    expect(orders.slice(0, 3)).toEqual(["gender", "age_band", "prefecture"]);
  });
});
