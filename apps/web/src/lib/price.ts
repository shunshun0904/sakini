/** 有料会員の月額の表示（Stripe の Price から読んだ金額。サーバーにもブラウザにも依存しない） */
export type MonthlyPrice = { amount: number; currency: string };

/** 例：「3,980円」。日本円は最小単位が1円。日本円でなければ null */
export function formatYen(price: MonthlyPrice | null): string | null {
  if (!price) return null;
  if (price.currency.toLowerCase() !== "jpy") return null;
  return `${price.amount.toLocaleString("ja-JP")}円`;
}

/** 例：「月額 3,980円（税込）」 */
export function formatMonthlyPrice(price: MonthlyPrice | null): string | null {
  const yen = formatYen(price);
  return yen ? `月額 ${yen}（税込）` : null;
}
