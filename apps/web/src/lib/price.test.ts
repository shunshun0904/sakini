import { describe, expect, it } from "vitest";
import { formatMonthlyPrice, formatYen } from "./price";

describe("月額の表示", () => {
  it("日本円は3桁ごとに区切る", () => {
    expect(formatYen({ amount: 3980, currency: "jpy" })).toBe("3,980円");
    expect(formatMonthlyPrice({ amount: 3980, currency: "JPY" })).toBe("月額 3,980円（税込）");
  });

  it("価格がない、または日本円でなければ表示しない（画面では「準備中」などにする）", () => {
    expect(formatYen(null)).toBeNull();
    expect(formatMonthlyPrice(null)).toBeNull();
    expect(formatMonthlyPrice({ amount: 1000, currency: "usd" })).toBeNull();
  });
});
