import { cookies } from "next/headers";
import {
  ATTRIBUTION_COOKIE,
  REFERRAL_COOKIE,
  TERMS_VERSION,
  consentRequestSchema,
  normalizeReferralCode,
  resolveNextPath,
  type ConsentResponse,
  type ReferralClaimResult,
  type TermsVersionResponse,
} from "@sakini/shared";
import { requireRequestAuth } from "@/lib/auth";
import { recordAccountSignals } from "@/lib/account-signals";
import { HttpError, clientIp, jsonResponse, parseJsonBody, withErrorHandling } from "@/lib/http";
import { loadOnboardingState } from "@/lib/onboarding";
import { enforceRateLimit } from "@/lib/rate-limit";
import { recordSignupAttribution, signupAttributionOf } from "@/lib/signup-attribution";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";

/**
 * GET /api/consent：いまの規約の版を返す（ログイン不要。DB は読まない）。
 * アプリは、組み込んだ版ではなくこの版で同意済みかを判定し、同意のときにこの版を送る。
 * 規約を改定して Web を出し直せば、古いアプリの人にも同意の画面が出る（設計判断 175）
 */
export const GET = withErrorHandling(async () =>
  jsonResponse<TermsVersionResponse>({ termsVersion: TERMS_VERSION }),
);

/**
 * POST /api/consent：同意日時と規約バージョンを記録する。
 * 友だちからの招待コードがあれば先に使う（使えないコードなら、入力の誤りとして同意も保存しない）。
 * はじめての同意（登録）のときは、広告などの来た元も記録する（設計判断 129。Web は Cookie、アプリは送られた値）。
 */
export const POST = withErrorHandling(async (request: Request) => {
  const { user, supabase, via } = await requireRequestAuth(request);
  const body = await parseJsonBody(request, consentRequestSchema);
  await enforceRateLimit(supabase, "consent");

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
  // 広告などの来た元（設計判断 129）。同意日時を書く前に呼ぶ（はじめての同意かどうかを DB の関数が確かめる）
  const cookieStore = await cookies();
  const attribution = signupAttributionOf(
    via,
    cookieStore.get(ATTRIBUTION_COOKIE)?.value,
    body.attribution,
    Date.now(),
  );
  if (attribution) await recordSignupAttribution(admin, user.id, attribution);
  const consentedAt = new Date().toISOString();
  const { error } = await admin
    .from("profiles")
    .update({ consented_at: consentedAt, terms_version: body.termsVersion })
    .eq("user_id", user.id)
    .not("status", "in", "(banned,deleted)");
  if (error) throw error;

  const state = await loadOnboardingState(supabase, user.id);
  if (!state) throw new HttpError("not_found");

  // 招待リンクで覚えておいたコードと広告の来た元は、使っても使わなくても、ここで忘れる
  // （Cookie を持つのはブラウザだけ。アプリの要求には、消すための Set-Cookie も返さない）
  if (via === "cookie") {
    cookieStore.delete(REFERRAL_COOKIE);
    cookieStore.delete(ATTRIBUTION_COOKIE);
  }

  return jsonResponse<ConsentResponse>({
    consentedAt,
    termsVersion: body.termsVersion,
    next: resolveNextPath(state),
    referral,
  });
});
