import { describe, expect, it } from "vitest";
import { summarizeFeedback, summarizeWithdrawalChoices, type FeedbackRow } from "./admin-feedback";

function row(overrides: Partial<FeedbackRow>): FeedbackRow {
  return {
    id: crypto.randomUUID(),
    source: "home",
    category: null,
    reasons: [],
    rating: null,
    body: null,
    created_at: "2026-11-20T00:00:00Z",
    ...overrides,
  };
}

describe("利用者の声の集計（設計判断 94）", () => {
  it("退会の理由を多い順に数え、一言は理由と一緒に新しい順に出す", () => {
    const summary = summarizeFeedback([
      row({
        source: "withdrawal",
        reasons: ["price", "few_matches"],
        created_at: "2026-11-20T00:00:00Z",
      }),
      row({
        source: "withdrawal",
        reasons: ["price"],
        body: "高い",
        created_at: "2026-11-21T00:00:00Z",
      }),
      row({
        source: "withdrawal",
        reasons: [],
        body: "理由なし",
        created_at: "2026-11-19T00:00:00Z",
      }),
    ]);
    expect(summary.withdrawal.total).toBe(3);
    expect(summary.withdrawal.reasons).toEqual([
      { label: "料金が合わない", count: 2 },
      { label: "AIマッチングが少ない", count: 1 },
    ]);
    expect(summary.withdrawal.comments.map((c) => [c.label, c.body])).toEqual([
      ["料金が合わない", "高い"],
      ["", "理由なし"],
    ]);
  });

  it("本マッチングのあとの一言は、答えた人だけで分布と平均を出し、答えなかった人は別に数える", () => {
    const summary = summarizeFeedback([
      row({ source: "after_match", rating: 5, body: "話しやすかった" }),
      row({ source: "after_match", rating: 4 }),
      row({ source: "after_match", rating: null }),
    ]);
    expect(summary.afterMatch.answered).toBe(2);
    expect(summary.afterMatch.skipped).toBe(1);
    expect(summary.afterMatch.average).toBe(4.5);
    expect(summary.afterMatch.distribution.map((d) => d.count)).toEqual([1, 1, 0, 0, 0]);
    expect(summary.afterMatch.comments.map((c) => [c.label, c.body])).toEqual([
      ["とても役立った", "話しやすかった"],
    ]);
  });

  it("ホームと問い合わせのご意見を、入口と種類つきで新しい順に並べる", () => {
    const summary = summarizeFeedback([
      row({
        source: "home",
        category: "feature",
        body: "夜も会話して",
        created_at: "2026-11-20T00:00:00Z",
      }),
      row({
        source: "contact",
        body: "問い合わせからのご意見",
        created_at: "2026-11-22T00:00:00Z",
      }),
    ]);
    expect(summary.opinions.map((o) => [o.label, o.body])).toEqual([
      ["お問い合わせ", "問い合わせからのご意見"],
      ["ホーム・ほしい機能", "夜も会話して"],
    ]);
  });

  it("まだ声がなければ、平均は空", () => {
    const summary = summarizeFeedback([]);
    expect(summary.afterMatch.average).toBeNull();
    expect(summary.withdrawal.reasons).toEqual([]);
    expect(summary.opinions).toEqual([]);
  });
});

describe("退会の手前の画面で選ばれた数（設計判断 125）", () => {
  it("選択肢の順に数え、選ばれていないものも0件で出す", () => {
    expect(
      summarizeWithdrawalChoices([
        { choice: "withdraw" },
        { choice: "pause" },
        { choice: "withdraw" },
        { choice: "unknown" },
      ]),
    ).toEqual([
      { choice: "pause", label: "お相手探しをお休みにした", count: 1 },
      { choice: "end_membership", label: "有料会員だけやめる（解約の画面へ進んだ）", count: 0 },
      { choice: "withdraw", label: "退会する（退会の確認へ進んだ）", count: 2 },
    ]);
  });
});
