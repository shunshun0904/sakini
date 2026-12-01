import type { GooglePlayAccountResponse } from "@sakini/shared";
import { requireRequestAuth } from "@/lib/auth";
import { getGooglePlay } from "@/lib/google-play";
import { HttpError, jsonResponse, withErrorHandling } from "@/lib/http";
import { assertMembershipPurchasable } from "@/lib/membership";
import { enforceRateLimit } from "@/lib/rate-limit";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";

/**
 * GET /api/billing/google-play/account：アプリ（Android）で有料会員の定期購入を始める前に呼ぶ（設計判断 106）。
 * 商品の ID と、購入に付ける ID（利用者ごとのランダムな値。Google Play の obfuscatedAccountId）を返す。
 * 申し込めない人（女性・すでに有料会員・正式公開の前など）には、Stripe の申し込みと同じ理由で断る
 */
export const GET = withErrorHandling(async (request: Request) => {
  const { user, supabase } = await requireRequestAuth(request);
  await enforceRateLimit(supabase, "googlePlayPurchase");

  const play = getGooglePlay();
  if (!play) {
    throw new HttpError(
      "precondition_failed",
      "アプリでの有料会員の申し込みは準備中です。しばらくしてからお試しください。",
    );
  }
  await assertMembershipPurchasable(supabase, user.id, { allowSubscribed: false });

  // 本人を確かめたうえで、本人の ID だけを作る・読む
  const admin = createSupabaseAdminClient();
  const { data: accountId, error } = await admin.rpc("google_play_account_id", {
    p_user_id: user.id,
  });
  if (error) throw error;
  if (!accountId) throw new HttpError("internal_error");
  return jsonResponse<GooglePlayAccountResponse>({ productId: play.productId, accountId });
});
