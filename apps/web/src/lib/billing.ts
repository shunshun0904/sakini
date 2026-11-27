import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { MEMBERSHIP_PLAN_MONTHS, type Database, type MembershipPlanMonths } from "@sakini/shared";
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

/**
 * メールアドレスを変えたら、決済サービスの顧客のメールアドレス（領収書などの送り先）もそろえる（設計判断 82）。
 * 有料会員の記録がない人と、決済が準備中のときは何もしない。失敗しても変更そのものは済んでいるので止めない
 * （本人の権限で自分の有料会員の記録を読む）
 */
export async function syncBillingEmail(
  supabase: SupabaseClient<Database>,
  userId: string,
  email: string,
): Promise<void> {
  const stripe = getStripe();
  if (!stripe) return;
  try {
    const { data, error } = await supabase
      .from("subscriptions")
      .select("customer_id")
      .eq("user_id", userId)
      .maybeSingle();
    if (error) throw error;
    if (!data?.customer_id) return;
    await stripe.customers.update(data.customer_id, { email });
  } catch (e) {
    console.error("[billing] failed to update the customer's email", e);
  }
}

export function billingReady(): boolean {
  return getStripe() !== null && serverEnv.stripePriceId !== "";
}

/** プランの Price の ID（未設定なら空） */
export function membershipPriceIdFor(months: MembershipPlanMonths): string {
  return months === 1 ? serverEnv.stripePriceId : serverEnv.stripeLongPlanPriceIds[months];
}

/**
 * 申し込みの画面に出すプラン（設計判断 131）。月額の Price があれば、Price を入れたプランだけを出す。
 * 決済がまだ準備中（月額の Price がない）ときは、すべてのプランの内容を見せる（申し込みは「準備中」で止まる）
 */
export function offeredMembershipPlanMonths(): MembershipPlanMonths[] {
  if (!serverEnv.stripePriceId) return [...MEMBERSHIP_PLAN_MONTHS];
  return MEMBERSHIP_PLAN_MONTHS.filter((months) => membershipPriceIdFor(months) !== "");
}

/**
 * 申し込みに使う Price を Stripe から読み、画面に出しているそのプランの料金と同じかを確かめる。
 * 未設定・読めない・食い違うときは null を返す（申し込みを止める）。
 */
export async function verifiedMembershipPriceId(
  stripe: Stripe,
  months: MembershipPlanMonths = 1,
): Promise<string | null> {
  const priceId = membershipPriceIdFor(months);
  if (!priceId) return null;
  try {
    const price = await stripe.prices.retrieve(priceId);
    const mismatch = membershipPriceMismatch(price, months);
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
