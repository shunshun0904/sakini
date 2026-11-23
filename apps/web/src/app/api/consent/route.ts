import { consentRequestSchema, resolveNextPath, type ConsentResponse } from "@sakini/shared";
import { requireRequestAuth } from "@/lib/auth";
import { HttpError, jsonResponse, parseJsonBody, withErrorHandling } from "@/lib/http";
import { loadOnboardingState } from "@/lib/onboarding";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";

/** POST /api/consent：同意日時と規約バージョンを記録する */
export const POST = withErrorHandling(async (request: Request) => {
  const { user, supabase } = await requireRequestAuth(request);
  const body = await parseJsonBody(request, consentRequestSchema);

  const admin = createSupabaseAdminClient();
  const consentedAt = new Date().toISOString();
  const { error } = await admin
    .from("profiles")
    .update({ consented_at: consentedAt, terms_version: body.termsVersion })
    .eq("user_id", user.id)
    .not("status", "in", "(banned,deleted)");
  if (error) throw error;

  const state = await loadOnboardingState(supabase, user.id);
  if (!state) throw new HttpError("not_found");

  return jsonResponse<ConsentResponse>({
    consentedAt,
    termsVersion: body.termsVersion,
    next: resolveNextPath(state),
  });
});
