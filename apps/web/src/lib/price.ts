import { MEMBERSHIP_MONTHLY_YEN } from "@sakini/shared";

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
 * Stripe の Price が、画面に出している料金（月額・税込み）と同じかを確かめる。
 * 違えば理由を返す（申し込みを止めてログに残す）。同じなら null。
 * 表示と請求額が食い違わないようにするため（特定商取引法の表示と実際の請求をそろえる）。
 */
export function membershipPriceMismatch(
  price: PriceFacts,
  expectedYen: number = MEMBERSHIP_MONTHLY_YEN,
): string | null {
  if (!price.active) return "the price is archived";
  if (price.type !== "recurring" || !price.recurring) return "the price is not recurring";
  if (price.recurring.interval !== "month" || price.recurring.interval_count !== 1) {
    return `billed every ${price.recurring.interval_count} ${price.recurring.interval}`;
  }
  if (price.currency.toLowerCase() !== "jpy") return `the currency is ${price.currency}`;
  if (price.unit_amount !== expectedYen) {
    return `the amount is ${price.unit_amount}, expected ${expectedYen}`;
  }
  // 税抜きの扱いだと、自動の税計算を有効にしたときに表示より高く請求される
  if (price.tax_behavior === "exclusive") return "tax would be added on top of the price";
  return null;
}
