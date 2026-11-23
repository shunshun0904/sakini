import "server-only";
import Stripe from "stripe";
import type { MonthlyPrice } from "@/lib/price";
import { serverEnv } from "@/lib/server-env";

export { formatMonthlyPrice, formatYen, type MonthlyPrice } from "@/lib/price";

/**
 * 決済（Stripe）。有料会員（女性以外のメッセージ）の月額課金に使う。
 * キーが未設定のあいだは null を返し、画面では「準備中」と表示する。
 */
let client: Stripe | null | undefined;

export function getStripe(): Stripe | null {
  if (client !== undefined) return client;
  const key = serverEnv.stripeSecretKey;
  client = key ? new Stripe(key, { appInfo: { name: "sakini" } }) : null;
  return client;
}

export function billingReady(): boolean {
  return getStripe() !== null && serverEnv.stripePriceId !== "";
}

let priceCache: { value: MonthlyPrice | null; expiresAt: number } | undefined;

/** 表示用の月額（Stripe の Price から読み、10分キャッシュする。読めなければ null） */
export async function getMonthlyPrice(now: number = Date.now()): Promise<MonthlyPrice | null> {
  if (priceCache && priceCache.expiresAt > now) return priceCache.value;
  const stripe = getStripe();
  const priceId = serverEnv.stripePriceId;
  let value: MonthlyPrice | null = null;
  if (stripe && priceId) {
    try {
      const price = await stripe.prices.retrieve(priceId);
      if (typeof price.unit_amount === "number") {
        value = { amount: price.unit_amount, currency: price.currency };
      }
    } catch (error) {
      console.error("[billing] failed to load price", error);
    }
  }
  priceCache = { value, expiresAt: now + 10 * 60 * 1000 };
  return value;
}
