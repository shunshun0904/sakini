import {
  areaRequestSchema,
  hasCurrentConsent,
  isBlockedStatus,
  resolveNextPath,
  type AreaResponse,
} from "@sakini/shared";
import { requireRequestAuth } from "@/lib/auth";
import { HttpError, jsonResponse, parseJsonBody, withErrorHandling } from "@/lib/http";
import { loadOnboardingState } from "@/lib/onboarding";
import { enforceRateLimit } from "@/lib/rate-limit";
import { getServiceArea } from "@/lib/service-area";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";

/**
 * POST /api/area：居住地を保存する。提供エリア外なら status を waitlisted にする。
 * 待機リストの人がエリア内へ変更したときは、手続きを再開できるよう onboarding に戻す。
 */
export const POST = withErrorHandling(async (request: Request) => {
  const { user, supabase } = await requireRequestAuth(request);
  const body = await parseJsonBody(request, areaRequestSchema);
  await enforceRateLimit(supabase, "area");

  const before = await loadOnboardingState(supabase, user.id);
  if (!before) throw new HttpError("not_found");
  if (isBlockedStatus(before.profile.status)) throw new HttpError("forbidden");
  if (!hasCurrentConsent(before.profile)) {
    throw new HttpError("precondition_failed", "先に利用規約などへの同意が必要です。");
  }

  const serviceArea = await getServiceArea();
  const inServiceArea = serviceArea.includes(body.prefecture);

  let status = before.profile.status;
  if (!inServiceArea) status = "waitlisted";
  else if (status === "waitlisted") status = "onboarding";

  const admin = createSupabaseAdminClient();
  const { error } = await admin
    .from("profiles")
    .update({ prefecture: body.prefecture, status })
    .eq("user_id", user.id);
  if (error) throw error;

  const after = await loadOnboardingState(supabase, user.id);
  if (!after) throw new HttpError("not_found");

  return jsonResponse<AreaResponse>({
    inServiceArea,
    status: status as AreaResponse["status"],
    next: resolveNextPath(after),
  });
});
