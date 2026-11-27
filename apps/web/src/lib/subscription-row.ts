import type { MembershipPlanMonths } from "@sakini/shared";
import type Stripe from "stripe";
import { planMonthsOfRecurring } from "@/lib/price";

export type SubscriptionRow = {
  user_id: string;
  provider: "stripe";
  customer_id: string;
  subscription_id: string;
  status: string;
  current_period_end: string | null;
  cancel_at_period_end: boolean;
  /** プランの期間（か月）。Price の間隔が 1・3・6・12 か月のどれでもなければ null（設計判断 131） */
  plan_months: MembershipPlanMonths | null;
};

/**
 * Stripe の定期購読を subscriptions の行にする。
 * 期間の終わり（次の更新日）は、今の API では定期購読のアイテムが持つ。
 * プランの期間は、アイテムの Price の間隔から出す（アイテムは1つ）
 */
export function subscriptionRow(
  subscription: Stripe.Subscription,
  userId: string,
): SubscriptionRow {
  const ends = subscription.items.data
    .map((item) => item.current_period_end)
    .filter((v): v is number => typeof v === "number");
  const periodEnd = ends.length > 0 ? Math.max(...ends) : null;
  return {
    user_id: userId,
    provider: "stripe",
    customer_id:
      typeof subscription.customer === "string" ? subscription.customer : subscription.customer.id,
    subscription_id: subscription.id,
    status: subscription.status,
    current_period_end: periodEnd !== null ? new Date(periodEnd * 1000).toISOString() : null,
    cancel_at_period_end: subscription.cancel_at_period_end,
    plan_months: planMonthsOfRecurring(subscription.items.data[0]?.price?.recurring),
  };
}

/** メッセージの権利がある状態（支払いの再試行中も、期間内は使える） */
export const ENTITLED_STATUSES = new Set(["active", "trialing", "past_due"]);
