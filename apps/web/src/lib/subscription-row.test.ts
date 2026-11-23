import type Stripe from "stripe";
import { describe, expect, it } from "vitest";
import { ENTITLED_STATUSES, subscriptionRow } from "./subscription-row";

function subscription(overrides: Partial<Stripe.Subscription> = {}): Stripe.Subscription {
  return {
    id: "sub_123",
    customer: "cus_123",
    status: "active",
    cancel_at_period_end: false,
    items: {
      data: [{ current_period_end: 1_798_000_000 } as Stripe.SubscriptionItem],
    } as Stripe.ApiList<Stripe.SubscriptionItem>,
    ...overrides,
  } as Stripe.Subscription;
}

describe("subscriptionRow", () => {
  it("Stripe の定期購読を subscriptions の行にする（更新日はアイテムから取る）", () => {
    expect(subscriptionRow(subscription(), "user-1")).toEqual({
      user_id: "user-1",
      provider: "stripe",
      customer_id: "cus_123",
      subscription_id: "sub_123",
      status: "active",
      current_period_end: new Date(1_798_000_000 * 1000).toISOString(),
      cancel_at_period_end: false,
    });
  });

  it("顧客がオブジェクトで来ても ID を取り出し、解約予定を記録する", () => {
    const row = subscriptionRow(
      subscription({
        customer: { id: "cus_obj" } as Stripe.Customer,
        cancel_at_period_end: true,
        status: "canceled",
      }),
      "user-2",
    );
    expect(row.customer_id).toBe("cus_obj");
    expect(row.cancel_at_period_end).toBe(true);
    expect(ENTITLED_STATUSES.has(row.status)).toBe(false);
  });

  it("支払いの再試行中（past_due）は、まだメッセージできる", () => {
    expect(ENTITLED_STATUSES.has("past_due")).toBe(true);
    expect(ENTITLED_STATUSES.has("unpaid")).toBe(false);
  });
});
