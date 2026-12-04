import {
  STORAGE_BUCKETS,
  ageRetryBlockedText,
  ageVerificationRequestSchema,
  isInServiceFlow,
  isOwnObjectPath,
  needsAgeVerificationSubmission,
  resolveNextPath,
  type AgeVerificationResponse,
} from "@sakini/shared";
import { requireRequestAuth } from "@/lib/auth";
import { recordAccountSignals } from "@/lib/account-signals";
import { HttpError, clientIp, jsonResponse, parseJsonBody, withErrorHandling } from "@/lib/http";
import { loadOnboardingState } from "@/lib/onboarding";
import { enforceRateLimit } from "@/lib/rate-limit";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";

/**
 * POST /api/age-verifications：年齢確認を申請する（顔認証の自撮りも一緒に出す）。
 *   1. 書類と自撮りの画像は、事前にブラウザ（またはアプリ）から非公開バケット id-documents の本人フォルダへアップロード済み
 *   2. ここでは画像の存在とポーズの指定を確かめ、生年月日を保存し、審査待ちとして登録する
 *      （指定したポーズは、DB のトリガーが申請に写す。利用者は選べない）
 *   3. 書類のとおりの姓・名も一緒に残す。運営が書類と照らし合わせ、承認するときに氏名と生年月日の符号にする
 *      （氏名そのものは審査が済むと DB が消す。設計判断 188）
 */
export const POST = withErrorHandling(async (request: Request) => {
  const { user, supabase } = await requireRequestAuth(request);
  await enforceRateLimit(supabase, "ageVerification");
  const body = await parseJsonBody(request, ageVerificationRequestSchema);

  const state = await loadOnboardingState(supabase, user.id);
  if (!state) throw new HttpError("not_found");
  if (!isInServiceFlow(state.profile)) {
    throw new HttpError("precondition_failed", "提供エリア内の居住地の登録が必要です。");
  }
  if (!needsAgeVerificationSubmission(state)) {
    throw new HttpError("conflict", "年齢確認はすでに申請済みです。");
  }
  // 却下が上限に達したら（同じ人の登録として却下したときも）、お問い合わせへ案内する
  // （設計判断 80・188。RLS でも止まる）
  const { data: retry, error: retryError } = await supabase.rpc("age_verification_retry");
  if (retryError) throw retryError;
  if (retry?.[0]?.blocked) {
    const { data: last, error: lastError } = await supabase
      .from("age_verifications")
      .select("reject_reason")
      .eq("user_id", user.id)
      .eq("status", "rejected")
      .order("reviewed_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (lastError) throw lastError;
    throw new HttpError("forbidden", ageRetryBlockedText(last?.reject_reason).title);
  }
  for (const field of ["storagePath", "selfiePath"] as const) {
    if (!isOwnObjectPath(user.id, body[field])) {
      throw new HttpError("validation_error", "画像の指定が正しくありません。", {
        [field]: "画像をアップロードし直してください",
      });
    }
  }

  // 自撮りのポーズは、画面を開いたときにサーバーが指定している
  const { data: challenge, error: challengeError } = await supabase
    .from("selfie_challenges")
    .select("pose")
    .maybeSingle();
  if (challengeError) throw challengeError;
  if (!challenge) {
    throw new HttpError(
      "precondition_failed",
      "自撮りのポーズの指定が見つかりません。ページを開き直して、表示されたポーズで撮影してください。",
    );
  }

  const admin = createSupabaseAdminClient();
  // 年齢確認を申し込んだ通信元を残す（不正な複数アカウントの検出。設計判断 100）
  await recordAccountSignals(admin, user.id, { ip: clientIp(request) });

  // アップロード済みの画像（書類と自撮り）があるか確かめる
  for (const field of ["storagePath", "selfiePath"] as const) {
    const [folder, fileName] = body[field].split("/");
    const { data: objects, error: listError } = await admin.storage
      .from(STORAGE_BUCKETS.idDocuments)
      .list(folder, { search: fileName, limit: 1 });
    if (listError) throw listError;
    if (!objects?.some((o) => o.name === fileName)) {
      throw new HttpError(
        "validation_error",
        "画像が見つかりません。アップロードし直してください。",
        { [field]: "画像が見つかりません" },
      );
    }
  }

  // 生年月日は運営が書類と照合する。承認後は変更できない
  const { error: profileError } = await admin
    .from("profiles")
    .update({ birth_date: body.birthDate })
    .eq("user_id", user.id)
    .is("age_verified_at", null);
  if (profileError) throw profileError;

  // 申請の登録は利用者の権限で行う（RLS が本人・審査待ち・本人フォルダを強制する）
  const { data: inserted, error: insertError } = await supabase
    .from("age_verifications")
    .insert({
      user_id: user.id,
      document_type: body.documentType,
      storage_path: body.storagePath,
      selfie_path: body.selfiePath,
      family_name: body.familyName,
      given_name: body.givenName || null,
    })
    .select("id, status")
    .single();
  if (insertError) {
    if (insertError.code === "23505")
      throw new HttpError("conflict", "年齢確認はすでに申請済みです。");
    throw insertError;
  }

  const after = await loadOnboardingState(supabase, user.id);
  return jsonResponse<AgeVerificationResponse>(
    {
      id: inserted.id,
      status: inserted.status,
      next: after ? resolveNextPath(after) : "/onboarding",
    },
    201,
  );
});
