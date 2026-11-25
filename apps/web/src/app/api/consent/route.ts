import { cookies } from "next/headers";
import {
  REFERRAL_COOKIE,
  consentRequestSchema,
  normalizeReferralCode,
  resolveNextPath,
  type ConsentResponse,
  type ReferralClaimResult,
} from "@sakini/shared";
import { requireRequestAuth } from "@/lib/auth";
import { recordAccountSignals } from "@/lib/account-signals";
import { HttpError, clientIp, jsonResponse, parseJsonBody, withErrorHandling } from "@/lib/http";
import { loadOnboardingState } from "@/lib/onboarding";
import { enforceRateLimit } from "@/lib/rate-limit";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";

/**
 * POST /api/consent：同意日時と規約バージョンを記録する。
 * 友だちからの招待コードがあれば先に使う（使えないコードなら、入力の誤りとして同意も保存しない）。
 */
export const POST = withErrorHandling(async (request: Request) => {
  const { user, supabase } = await requireRequestAuth(request);
  const body = await parseJsonBody(request, consentRequestSchema);
  await enforceRateLimit("consent", user.id);

  let referral: ReferralClaimResult | null = null;
  const inviteCode = normalizeReferralCode(body.inviteCode);
  if (inviteCode) {
    const { data, error } = await supabase.rpc("claim_referral", { p_code: inviteCode });
    if (error) throw error;
    referral = data as ReferralClaimResult;
    if (referral === "invalid") {
      throw new HttpError("validation_error", "招待コードを確かめてください。", {
        inviteCode: "この招待コードは使えません。入力を確かめるか、空欄にしてください。",
      });
    }
    if (referral === "self") {
      throw new HttpError("validation_error", "招待コードを確かめてください。", {
        inviteCode: "自分の招待コードは使えません。",
      });
    }
  }

  const admin = createSupabaseAdminClient();
  // 登録した通信元を残す（不正な複数アカウントの検出。設計判断 100）
  await recordAccountSignals(admin, user.id, { ip: clientIp(request) });
  const consentedAt = new Date().toISOString();
  const { error } = await admin
    .from("profiles")
    .update({ consented_at: consentedAt, terms_version: body.termsVersion })
    .eq("user_id", user.id)
    .not("status", "in", "(banned,deleted)");
  if (error) throw error;

  const state = await loadOnboardingState(supabase, user.id);
  if (!state) throw new HttpError("not_found");

  // 招待リンクで覚えておいたコードは、使っても使わなくても、ここで忘れる
  (await cookies()).delete(REFERRAL_COOKIE);

  return jsonResponse<ConsentResponse>({
    consentedAt,
    termsVersion: body.termsVersion,
    next: resolveNextPath(state),
    referral,
  });
});
