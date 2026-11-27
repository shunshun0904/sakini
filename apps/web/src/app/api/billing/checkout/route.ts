import {
  billingCheckoutRequestSchema,
  stripeCheckoutNote,
  type BillingSessionResponse,
} from "@sakini/shared";
import { requireRequestAuth } from "@/lib/auth";
import { getStripe, membershipPriceIdFor, verifiedMembershipPriceId } from "@/lib/billing";
import { checkoutBlock } from "@/lib/membership-checkout";
import { freeMonthsForCheckout, reserveFreeMonths } from "@/lib/referral-rewards";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { publicEnv } from "@/lib/env";
import { HttpError, jsonResponse, parseJsonBody, withErrorHandling } from "@/lib/http";
import { enforceRateLimit } from "@/lib/rate-limit";
import { safeNextPath } from "@/lib/redirect";
import { serverEnv } from "@/lib/server-env";

/**
 * POST /api/billing/checkout：有料会員の申し込み。Stripe Checkout の URL を返す。
 * プランは月額と3・6・12か月（months。省くと月額。設計判断 131）。
 * 女性は無料なので申し込めない。有料会員の状態は、支払いの後に Webhook で記録する。
 * Stripe の Price が画面の料金（そのプランの期間と額・税込み）と違えば、申し込みを止める。
 * 友だち紹介の「1か月無料」が残っていれば、その分を無料期間にする（申し込みが完了したら使ったことにする）。
 * 事前登録・β版の間は、全員がすべての機能を無料で使えるので、申し込みを受け付けない。
 * 画面は、最終確認画面（/membership/confirm。設計判断 110）で申し込みの内容を見せてから、ここを呼ぶ。
 * 申し込めるかの決まりは、その画面と同じ（checkoutBlock）
 */
export const POST = withErrorHandling(async (request: Request) => {
  const { user, supabase } = await requireRequestAuth(request);
  const body = await parseJsonBody(request, billingCheckoutRequestSchema);
  await enforceRateLimit("billingCheckout", user.id);

  const block = await checkoutBlock(supabase, user.id);
  if (block) throw new HttpError(block.code, block.message);

  const months = body.months ?? 1;
  const stripe = getStripe();
  if (!stripe || !serverEnv.stripePriceId || !membershipPriceIdFor(months)) {
    throw new HttpError(
      "precondition_failed",
      "有料会員の申し込みは準備中です。しばらくしてからお試しください。",
    );
  }

  const subscriptionResult = await supabase
    .from("subscriptions")
    .select("customer_id")
    .eq("user_id", user.id)
    .maybeSingle();

  const priceId = await verifiedMembershipPriceId(stripe, months);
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
    // 支払いを確定するボタンのそばに、自動で更新することと解約の方法を出す（最終確認画面の内容とそろえる）
    custom_text: { submit: { message: stripeCheckoutNote(months) } },
    success_url: back("success"),
    cancel_url: back("canceled"),
  });
  if (!session.url) throw new HttpError("internal_error");
  await reserveFreeMonths(admin, freeMonths.ids, session.id);
  return jsonResponse<BillingSessionResponse>({ url: session.url });
});
