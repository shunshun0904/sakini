import { describe, expect, it } from "vitest";
import { cacheReadShare, estimateUsd, summarizeCost, type BatchDay } from "./llm-cost";

function day(runDate: string, overrides: Partial<BatchDay> = {}): BatchDay {
  return {
    run_date: runDate,
    done: 10,
    failed: 0,
    input_tokens: 86_000,
    output_tokens: 31_000,
    cache_write_tokens: 54_000,
    cache_read_tokens: 177_000,
    ...overrides,
  };
}

describe("LLM 費用の目安（設計判断 98）", () => {
  it("トークンの種類ごとの単価で計算する", () => {
    // 入力 $0.10・出力 $0.50・キャッシュの書き込み $0.125・読み出し $0.01（100万トークンあたり）
    expect(
      estimateUsd({
        input_tokens: 1_000_000,
        output_tokens: 1_000_000,
        cache_write_tokens: 1_000_000,
        cache_read_tokens: 1_000_000,
      }),
    ).toBeCloseTo(0.735, 6);
  });

  it("キャッシュから読んだ入力の割合を出す（入力がなければ null）", () => {
    expect(
      cacheReadShare({
        input_tokens: 20,
        output_tokens: 999,
        cache_write_tokens: 30,
        cache_read_tokens: 50,
      }),
    ).toBeCloseTo(0.5, 6);
    expect(
      cacheReadShare({
        input_tokens: 0,
        output_tokens: 5,
        cache_write_tokens: 0,
        cache_read_tokens: 0,
      }),
    ).toBeNull();
  });

  it("期間の費用・1会話あたり・利用中の人1人あたりをまとめる", () => {
    const first = day("2026-12-02");
    const days = [first, day("2026-12-01", { done: 8, failed: 2 })];
    const summary = summarizeCost(
      days,
      new Map([
        ["2026-12-01", 90],
        ["2026-12-02", 110],
      ]),
    );
    const perDay = estimateUsd(first);
    expect(summary.usd).toBeCloseTo(perDay * 2, 9);
    expect(summary.sessions).toBe(20);
    expect(summary.perSessionUsd).toBeCloseTo((perDay * 2) / 20, 9);
    // 記録のある日の利用中の人の平均（100人）で割る
    expect(summary.perUserUsd).toBeCloseTo((perDay * 2) / 100, 9);
    expect(summary.cacheReadShare).toBeCloseTo(177 / (86 + 54 + 177), 6);
  });

  it("会話も利用中の人の記録もなければ、1会話あたりと1人あたりは出さない", () => {
    const summary = summarizeCost([], new Map());
    expect(summary).toEqual({
      usd: 0,
      sessions: 0,
      perSessionUsd: null,
      cacheReadShare: null,
      perUserUsd: null,
    });
  });
});
