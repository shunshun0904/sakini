import "server-only";
import Stripe from "stripe";
import { membershipPriceMismatch } from "@/lib/price";
import { serverEnv } from "@/lib/server-env";

/**
 * 決済（Stripe）。有料会員（女性以外のメッセージ）の月額課金に使う。
 * キーが未設定のあいだは null を返し、申し込みでは「準備中」と表示する。
 * 画面に出す金額は `@sakini/shared` の MEMBERSHIP_MONTHLY_YEN（Stripe からは読まない）。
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

/**
 * 申し込みに使う Price を Stripe から読み、画面に出している料金と同じかを確かめる。
 * 未設定・読めない・食い違うときは null を返す（申し込みを止める）。
 */
export async function verifiedMembershipPriceId(stripe: Stripe): Promise<string | null> {
  const priceId = serverEnv.stripePriceId;
  if (!priceId) return null;
  try {
    const price = await stripe.prices.retrieve(priceId);
    const mismatch = membershipPriceMismatch(price);
    if (mismatch) {
      console.error(
        `[billing] the Stripe price ${priceId} does not match the displayed price: ${mismatch}`,
      );
      return null;
    }
    return price.id;
  } catch (error) {
    console.error("[billing] failed to load the Stripe price", error);
    return null;
  }
}
