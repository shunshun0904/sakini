import "server-only";
import Stripe from "stripe";
import { serverEnv } from "@/lib/server-env";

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

export type MonthlyPrice = { amount: number; currency: string };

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

/** 例：「月額 3,980円（税込）」。日本円は最小単位が1円 */
export function formatMonthlyPrice(price: MonthlyPrice | null): string | null {
  if (!price) return null;
  if (price.currency.toLowerCase() !== "jpy") return null;
  return `月額 ${price.amount.toLocaleString("ja-JP")}円（税込）`;
}
