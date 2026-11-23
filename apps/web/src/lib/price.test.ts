import { describe, expect, it } from "vitest";
import { membershipPriceMismatch, type PriceFacts } from "./price";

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
