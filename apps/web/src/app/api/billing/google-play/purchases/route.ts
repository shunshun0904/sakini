import {
  googlePlayPurchaseRequestSchema,
  type GooglePlayPurchaseResponse,
  type Json,
} from "@sakini/shared";
import { requireRequestAuth } from "@/lib/auth";
import { getGooglePlay } from "@/lib/google-play";
import { HttpError, jsonResponse, parseJsonBody, withErrorHandling } from "@/lib/http";
import { assertMembershipPurchasable } from "@/lib/membership";
import { enforceRateLimit } from "@/lib/rate-limit";
import { ENTITLED_STATUSES } from "@/lib/subscription-row";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";

const REFUNDED = "この購入は承認しないため、3日ほどで Google Play から自動で返金されます。";

/**
 * POST /api/billing/google-play/purchases：アプリで Google Play の定期購入をした後に、購入トークンを
 * Google Play Developer API で確かめ、有料会員にして購入を承認する（設計判断 106）。
 *   * 購入に付けた ID が本人のものでなければ受け付けない（DB の record_google_play_purchase が確かめる）
 *   * Web（Stripe）や別の購入ですでに有料会員なら承認しない（承認しなければ Google Play が返金する）
 *   * 同じ購入を何度確かめても同じ結果になる（承認に失敗したら、もう一度呼べばよい）
 */
export const POST = withErrorHandling(async (request: Request) => {
  const { user, supabase } = await requireRequestAuth(request);
  const body = await parseJsonBody(request, googlePlayPurchaseRequestSchema);
  await enforceRateLimit(supabase, "googlePlayPurchase");

  const play = getGooglePlay();
  if (!play) {
    throw new HttpError(
      "precondition_failed",
      "アプリでの有料会員の申し込みは準備中です。しばらくしてからお試しください。",
    );
  }
  if (body.productId !== play.productId) {
    throw new HttpError("validation_error", "購入した商品が正しくありません。");
  }
  await assertMembershipPurchasable(supabase, user.id, { allowSubscribed: true });

  const purchase = await play.getSubscription(body.purchaseToken);
  if (!purchase?.lineItems?.some((item) => item.productId === play.productId)) {
    throw new HttpError("not_found", "購入を確かめられませんでした。");
  }

  // 本人と購入を確かめたうえで、購入の状態と有料会員の状態を書く
  const admin = createSupabaseAdminClient();
  const { data, error } = await admin.rpc("record_google_play_purchase", {
    p_purchase_token: body.purchaseToken,
    p_purchase: purchase as Json,
    p_user_id: user.id,
  });
  if (error) {
    if (error.code === "42501") {
      throw new HttpError("forbidden", "この購入は、ほかのアカウントのものです。");
    }
    throw error;
  }
  const result = data?.[0];
  if (!result) throw new HttpError("internal_error");
  if (result.outcome === "stripe_active") {
    throw new HttpError("conflict", `すでに Web で有料会員です。${REFUNDED}`);
  }
  if (result.outcome === "already_subscribed") {
    throw new HttpError("conflict", `すでに Google Play で有料会員です。${REFUNDED}`);
  }

  if (result.should_acknowledge) {
    await play.acknowledge(body.purchaseToken);
    const { error: updateError } = await admin
      .from("google_play_purchases")
      .update({ acknowledged: true })
      .eq("purchase_token", body.purchaseToken);
    if (updateError) throw updateError;
  }
  const status = result.status ?? "canceled";
  return jsonResponse<GooglePlayPurchaseResponse>({
    status,
    subscribed: ENTITLED_STATUSES.has(status),
  });
});
