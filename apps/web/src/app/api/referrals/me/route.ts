import type { ReferralSummary } from "@sakini/shared";
import { requireRequestAuth } from "@/lib/auth";
import { HttpError, jsonResponse, withErrorHandling } from "@/lib/http";
import { loadReferralSummary } from "@/lib/referral-rewards";

/**
 * GET /api/referrals/me：自分の招待コード（なければ作る）と、紹介と特典の状況。
 * 本人の権限（RLS）で読むので、ほかの人の紹介や特典は返らない。
 */
export const GET = withErrorHandling(async (request: Request) => {
  const { user, supabase } = await requireRequestAuth(request);
  try {
    return jsonResponse<ReferralSummary>(await loadReferralSummary(supabase, user.id));
  } catch (error) {
    if (error && typeof error === "object" && "code" in error && error.code === "42501") {
      throw new HttpError("forbidden", "いまは友だちを招待できません。");
    }
    throw error;
  }
});
