import {
  billingCheckoutRequestSchema,
  isFreePhase,
  type BillingSessionResponse,
} from "@sakini/shared";
import { requireRequestAuth } from "@/lib/auth";
import { getStripe, verifiedMembershipPriceId } from "@/lib/billing";
import { freeMonthsForCheckout, reserveFreeMonths } from "@/lib/referral-rewards";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { publicEnv } from "@/lib/env";
import { HttpError, jsonResponse, parseJsonBody, withErrorHandling } from "@/lib/http";
import { enforceRateLimit } from "@/lib/rate-limit";
import { safeNextPath } from "@/lib/redirect";
import { serverEnv } from "@/lib/server-env";
import { getServicePhase } from "@/lib/service-phase";

/**
 * POST /api/billing/checkout：有料会員（月額）の申し込み。Stripe Checkout の URL を返す。
 * 女性は無料なので申し込めない。有料会員の状態は、支払いの後に Webhook で記録する。
 * Stripe の Price が画面の料金（月額 2,980円・税込み）と違えば、申し込みを止める。
 * 友だち紹介の「1か月無料」が残っていれば、その分を無料期間にする（申し込みが完了したら使ったことにする）。
 * 事前登録・β版の間は、全員がすべての機能を無料で使えるので、申し込みを受け付けない。
 */
export const POST = withErrorHandling(async (request: Request) => {
  const { user, supabase } = await requireRequestAuth(request);
  const body = await parseJsonBody(request, billingCheckoutRequestSchema);
  await enforceRateLimit("billingCheckout", user.id);

  if (isFreePhase(await getServicePhase())) {
    throw new HttpError(
      "conflict",
      "正式公開までは、すべての機能を無料でご利用いただけます。有料会員の申し込みは、正式公開の後に始まります。",
    );
  }

  const stripe = getStripe();
  if (!stripe || !serverEnv.stripePriceId) {
    throw new HttpError(
      "precondition_failed",
      "有料会員の申し込みは準備中です。しばらくしてからお試しください。",
    );
  }

  const [accessResult, profileResult, subscriptionResult] = await Promise.all([
    supabase.rpc("messaging_access"),
    supabase.from("profiles").select("status").eq("user_id", user.id).single(),
    supabase.from("subscriptions").select("customer_id").eq("user_id", user.id).maybeSingle(),
  ]);
  if (accessResult.error) throw accessResult.error;
  if (profileResult.error) throw profileResult.error;
  const access = accessResult.data?.[0];
  if (!access) throw new HttpError("not_found");
  if (!["active", "paused"].includes(profileResult.data.status)) {
    throw new HttpError("precondition_failed", "登録の手続きが終わってから申し込めます。");
  }
  if (access.reason === "female") {
    throw new HttpError("conflict", "女性は無料でメッセージできます。");
  }
  if (access.reason === "subscribed") throw new HttpError("conflict", "すでに有料会員です。");

  const priceId = await verifiedMembershipPriceId(stripe);
  if (!priceId) {
    throw new HttpError(
      "precondition_failed",
      "有料会員の申し込みは準備中です。しばらくしてからお試しください。",
    );
  }

  const returnTo = safeNextPath(body.returnTo, "/mypage");
  const back = (status: string) =>
    `${publicEnv.siteUrl}${returnTo}${returnTo.includes("?") ? "&" : "?"}billing=${status}`;
  const customerId = subscriptionResult.data?.customer_id;
  // 本人の認証と状態を確かめた後に、特典の確認と予約のため service role を使う
  const admin = createSupabaseAdminClient();
  const freeMonths = await freeMonthsForCheckout(admin, user.id);
  const session = await stripe.checkout.sessions.create({
    mode: "subscription",
    line_items: [{ price: priceId, quantity: 1 }],
    ...(customerId ? { customer: customerId } : user.email ? { customer_email: user.email } : {}),
    client_reference_id: user.id,
    metadata: { user_id: user.id },
    subscription_data: {
      metadata: { user_id: user.id },
      ...(freeMonths.trialDays > 0 ? { trial_period_days: freeMonths.trialDays } : {}),
    },
    locale: "ja",
    success_url: back("success"),
    cancel_url: back("canceled"),
  });
  if (!session.url) throw new HttpError("internal_error");
  await reserveFreeMonths(admin, freeMonths.ids, session.id);
  return jsonResponse<BillingSessionResponse>({ url: session.url });
});
