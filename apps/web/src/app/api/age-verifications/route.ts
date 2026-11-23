import {
  STORAGE_BUCKETS,
  ageVerificationRequestSchema,
  isInServiceFlow,
  isOwnObjectPath,
  needsAgeVerificationSubmission,
  resolveNextPath,
  type AgeVerificationResponse,
} from "@sakini/shared";
import { requireRequestAuth } from "@/lib/auth";
import { HttpError, jsonResponse, parseJsonBody, withErrorHandling } from "@/lib/http";
import { loadOnboardingState } from "@/lib/onboarding";
import { enforceRateLimit } from "@/lib/rate-limit";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";

/**
 * POST /api/age-verifications：年齢確認を申請する。
 *   1. 画像は事前にブラウザ（またはアプリ）から非公開バケット id-documents の本人フォルダへアップロード済み
 *   2. ここでは画像の存在を確かめ、生年月日を保存し、審査待ちとして登録する
 */
export const POST = withErrorHandling(async (request: Request) => {
  const { user, supabase } = await requireRequestAuth(request);
  await enforceRateLimit("ageVerification", user.id);
  const body = await parseJsonBody(request, ageVerificationRequestSchema);

  const state = await loadOnboardingState(supabase, user.id);
  if (!state) throw new HttpError("not_found");
  if (!isInServiceFlow(state.profile)) {
    throw new HttpError("precondition_failed", "提供エリア内の居住地の登録が必要です。");
  }
  if (!needsAgeVerificationSubmission(state)) {
    throw new HttpError("conflict", "年齢確認はすでに申請済みです。");
  }
  if (!isOwnObjectPath(user.id, body.storagePath)) {
    throw new HttpError("validation_error", "画像の指定が正しくありません。", {
      storagePath: "画像をアップロードし直してください",
    });
  }

  const admin = createSupabaseAdminClient();

  // アップロード済みの画像があるか確かめる
  const [folder, fileName] = body.storagePath.split("/");
  const { data: objects, error: listError } = await admin.storage
    .from(STORAGE_BUCKETS.idDocuments)
    .list(folder, { search: fileName, limit: 1 });
  if (listError) throw listError;
  if (!objects?.some((o) => o.name === fileName)) {
    throw new HttpError(
      "validation_error",
      "画像が見つかりません。アップロードし直してください。",
      {
        storagePath: "画像が見つかりません",
      },
    );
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
    .insert({ user_id: user.id, document_type: body.documentType, storage_path: body.storagePath })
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
