import type { BillingSessionResponse } from "@sakini/shared";
import { requireRequestAuth } from "@/lib/auth";
import { getStripe } from "@/lib/billing";
import { publicEnv } from "@/lib/env";
import { HttpError, jsonResponse, withErrorHandling } from "@/lib/http";
import { GOOGLE_PLAY_MANAGE_MESSAGE } from "@/lib/membership-text";
import { enforceRateLimit } from "@/lib/rate-limit";

/**
 * POST /api/billing/portal：お支払い方法の変更と解約（Stripe のカスタマーポータル）。URL を返す。
 */
export const POST = withErrorHandling(async (request: Request) => {
  const { user, supabase } = await requireRequestAuth(request);
  await enforceRateLimit(supabase, "billingPortal");
  const stripe = getStripe();
  if (!stripe) throw new HttpError("precondition_failed", "決済の管理は準備中です。");

  const { data, error } = await supabase
    .from("subscriptions")
    .select("provider, customer_id")
    .eq("user_id", user.id)
    .maybeSingle();
  if (error) throw error;
  // アプリの Google Play で申し込んだ人は、Google Play で管理する（設計判断 106）
  if (data?.provider === "google_play") {
    throw new HttpError("conflict", GOOGLE_PLAY_MANAGE_MESSAGE);
  }
  if (!data?.customer_id) throw new HttpError("not_found", "有料会員の記録がありません。");

  const session = await stripe.billingPortal.sessions.create({
    customer: data.customer_id,
    return_url: `${publicEnv.siteUrl}/mypage`,
    locale: "ja",
  });
  return jsonResponse<BillingSessionResponse>({ url: session.url });
});
