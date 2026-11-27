import { describe, expect, it } from "vitest";
import { membershipPriceMismatch, planMonthsOfRecurring, type PriceFacts } from "./price";

const monthly2980: PriceFacts = {
  active: true,
  type: "recurring",
  currency: "jpy",
  unit_amount: 2980,
  recurring: { interval: "month", interval_count: 1 },
  tax_behavior: "inclusive",
};

describe("Stripe の Price と表示している料金の照合", () => {
  it("月額 2,980円（日本円・毎月・税込みか未指定）なら申し込める", () => {
    expect(membershipPriceMismatch(monthly2980)).toBeNull();
    expect(membershipPriceMismatch({ ...monthly2980, tax_behavior: "unspecified" })).toBeNull();
    expect(membershipPriceMismatch({ ...monthly2980, tax_behavior: null })).toBeNull();
    expect(membershipPriceMismatch({ ...monthly2980, currency: "JPY" })).toBeNull();
  });

  it("金額が違えば止める", () => {
    expect(membershipPriceMismatch({ ...monthly2980, unit_amount: 3980 })).toMatch(/3980/);
    expect(membershipPriceMismatch({ ...monthly2980, unit_amount: null })).not.toBeNull();
  });

  it("毎月でない、定期でない、日本円でない、使われていない価格は止める", () => {
    const yearly = { ...monthly2980, recurring: { interval: "year", interval_count: 1 } };
    const everyTwoMonths = { ...monthly2980, recurring: { interval: "month", interval_count: 2 } };
    expect(membershipPriceMismatch(yearly)).not.toBeNull();
    expect(membershipPriceMismatch(everyTwoMonths)).not.toBeNull();
    expect(
      membershipPriceMismatch({ ...monthly2980, type: "one_time", recurring: null }),
    ).not.toBeNull();
    expect(membershipPriceMismatch({ ...monthly2980, currency: "usd" })).not.toBeNull();
    expect(membershipPriceMismatch({ ...monthly2980, active: false })).not.toBeNull();
  });

  it("税抜きの価格は止める（税が上乗せされると表示と請求額が食い違う）", () => {
    expect(membershipPriceMismatch({ ...monthly2980, tax_behavior: "exclusive" })).not.toBeNull();
  });
});

describe("3・6・12か月のプランの Price（設計判断 131）", () => {
  const price = (amount: number, interval: string, count: number): PriceFacts => ({
    ...monthly2980,
    unit_amount: amount,
    recurring: { interval, interval_count: count },
  });

  it("定期の間隔から、プランの期間を出す（毎年は12か月）", () => {
    expect(planMonthsOfRecurring({ interval: "month", interval_count: 1 })).toBe(1);
    expect(planMonthsOfRecurring({ interval: "month", interval_count: 3 })).toBe(3);
    expect(planMonthsOfRecurring({ interval: "month", interval_count: 6 })).toBe(6);
    expect(planMonthsOfRecurring({ interval: "month", interval_count: 12 })).toBe(12);
    expect(planMonthsOfRecurring({ interval: "year", interval_count: 1 })).toBe(12);
    expect(planMonthsOfRecurring({ interval: "month", interval_count: 2 })).toBeNull();
    expect(planMonthsOfRecurring({ interval: "week", interval_count: 4 })).toBeNull();
    expect(planMonthsOfRecurring(null)).toBeNull();
  });

  it("そのプランの期間と額（税込み）なら申し込める", () => {
    expect(membershipPriceMismatch(price(8040, "month", 3), 3)).toBeNull();
    expect(membershipPriceMismatch(price(14280, "month", 6), 6)).toBeNull();
    expect(membershipPriceMismatch(price(23760, "year", 1), 12)).toBeNull();
    expect(membershipPriceMismatch(price(23760, "month", 12), 12)).toBeNull();
  });

  it("期間か額が違えば止める（別のプランの Price を入れ間違えたときも）", () => {
    expect(membershipPriceMismatch(price(8040, "month", 3), 6)).toMatch(/expected every 6/);
    expect(membershipPriceMismatch(price(14000, "month", 6), 6)).toMatch(/expected 14280/);
    expect(membershipPriceMismatch(monthly2980, 12)).not.toBeNull();
    expect(membershipPriceMismatch(price(23760, "year", 1), 1)).not.toBeNull();
  });
});
