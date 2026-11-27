import { isMembershipPlanMonths, membershipPlan, type MembershipPlanMonths } from "@sakini/shared";

/** 申し込みの前に照合する Stripe の Price の項目（Stripe.Price の一部） */
export type PriceFacts = {
  active: boolean;
  type: string;
  currency: string;
  unit_amount: number | null;
  recurring: { interval: string; interval_count: number } | null;
  tax_behavior: string | null;
};

/**
 * 定期の間隔から、プランの期間（か月）を出す。毎月×N は N か月、毎年は12か月。
 * 1・3・6・12 か月のどれでもなければ null
 */
export function planMonthsOfRecurring(
  recurring: { interval: string; interval_count: number } | null | undefined,
): MembershipPlanMonths | null {
  if (!recurring) return null;
  const months =
    recurring.interval === "month"
      ? recurring.interval_count
      : recurring.interval === "year"
        ? recurring.interval_count * 12
        : null;
  return isMembershipPlanMonths(months) ? months : null;
}

/**
 * Stripe の Price が、画面に出している料金（そのプランの期間と額・税込み）と同じかを確かめる。
 * 違えば理由を返す（申し込みを止めてログに残す）。同じなら null。
 * 表示と請求額が食い違わないようにするため（特定商取引法の表示と実際の請求をそろえる）。
 */
export function membershipPriceMismatch(
  price: PriceFacts,
  months: MembershipPlanMonths = 1,
): string | null {
  const expectedYen = membershipPlan(months).totalYen;
  if (!price.active) return "the price is archived";
  if (price.type !== "recurring" || !price.recurring) return "the price is not recurring";
  if (planMonthsOfRecurring(price.recurring) !== months) {
    return `billed every ${price.recurring.interval_count} ${price.recurring.interval}, expected every ${months} month(s)`;
  }
  if (price.currency.toLowerCase() !== "jpy") return `the currency is ${price.currency}`;
  if (price.unit_amount !== expectedYen) {
    return `the amount is ${price.unit_amount}, expected ${expectedYen}`;
  }
  // 税抜きの扱いだと、自動の税計算を有効にしたときに表示より高く請求される
  if (price.tax_behavior === "exclusive") return "tax would be added on top of the price";
  return null;
}
