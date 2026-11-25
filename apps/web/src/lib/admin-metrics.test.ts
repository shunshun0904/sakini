import { describe, expect, it } from "vitest";
import {
  TREND_COLUMNS,
  metricTiles,
  trendRows,
  type AdminMetricsRow,
  type AdminTrendRow,
} from "./admin-metrics";

const ROW: AdminMetricsRow = {
  area_registered: 200,
  area_verified: 150,
  verified_users: 120,
  proposals_week: 300,
  proposals_decided: 240,
  proposals_accepted: 60,
  matches_week: 20,
  matches_round_trip: 9,
  input_tokens_month: 10_000_000,
  output_tokens_month: 1_000_000,
  cache_write_tokens_month: 0,
  cache_read_tokens_month: 0,
};

describe("公開後に追う指標", () => {
  it("設計書の6つを、分子と分母が分かる形で出す", () => {
    const tiles = metricTiles(ROW);
    expect(tiles.map((t) => [t.label, t.value])).toEqual([
      ["年齢確認完了率", "75%"],
      ["1人あたり提案数（直近7日）", "2.5件"],
      ["本人承認率（直近7日）", "25%"],
      ["マッチ数（直近7日）", "20件"],
      ["往復率（直近7日）", "45%"],
      // 入力 1000万 × $0.10 + 出力 100万 × $0.50 = $1.50。120人で割る
      ["1人あたりLLM費用（直近30日）", "$0.0125"],
    ]);
    expect(tiles[0]?.detail).toContain("提供エリア内の登録者 200人のうち、年齢確認が済んだ 150人");
    expect(tiles[2]?.detail).toContain("回答待ちは除き、期限切れは含める");
    expect(tiles[5]?.detail).toContain("$1.50");
    expect(tiles.map((t) => t.why)).toContain("無料運営を続けられるかを見る");
  });

  it("分母が0のときは「—」にする（0で割らない）", () => {
    const empty = metricTiles({
      ...ROW,
      area_registered: 0,
      area_verified: 0,
      verified_users: 0,
      proposals_decided: 0,
      proposals_accepted: 0,
      matches_week: 0,
      matches_round_trip: 0,
    });
    expect(empty.map((t) => t.value)).toEqual(["—", "—", "—", "0件", "—", "—"]);
  });
});

describe("週ごとの推移", () => {
  const week = (overrides: Partial<AdminTrendRow>): AdminTrendRow => ({
    week_start: "2026-11-23",
    registered: 40,
    age_verified: 25,
    ai_matches: 12,
    matches: 4,
    matches_messaged: 3,
    new_paid: 2,
    paid_members: 7,
    ...overrides,
  });

  it("週の初め（月曜）を見出しにし、メッセージの開始は本マッチングのうちの割合も出す", () => {
    const rows = trendRows([
      week({}),
      week({
        week_start: "2026-11-16",
        matches: 0,
        matches_messaged: 0,
        paid_members: null as unknown as number,
      }),
    ]);
    expect(rows[0]).toEqual({
      week: "11/23〜",
      thisWeek: true,
      registered: 40,
      ageVerified: 25,
      aiMatches: 12,
      matches: 4,
      messaged: "3件（75%）",
      newPaid: 2,
      paidMembers: "7人",
    });
    // 本マッチングがない週は割合を出さない。数を残す前の週の有料会員は「—」
    expect(rows[1]).toMatchObject({
      week: "11/16〜",
      thisWeek: false,
      messaged: "0件",
      paidMembers: "—",
    });
  });

  it("表の列は、新規登録から有料会員までの7つ", () => {
    expect(TREND_COLUMNS.map((c) => c.label)).toEqual([
      "新規登録",
      "年齢確認",
      "AIマッチング",
      "本マッチング",
      "メッセージの開始",
      "新しい有料会員",
      "有料会員（週の終わり）",
    ]);
  });
});
