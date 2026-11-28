import {
  isInServiceFlow,
  resolveNextPath,
  type AgentGenerateResponse,
  type Persona,
} from "@sakini/shared";
import { requireRequestAuth } from "@/lib/auth";
import { HttpError, jsonResponse, withErrorHandling } from "@/lib/http";
import { loadOnboardingState } from "@/lib/onboarding";
import { enforceRateLimit } from "@/lib/rate-limit";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { callWorker } from "@/lib/worker";

/**
 * POST /api/agent/generate：ワーカーで質問票からペルソナを生成し、新バージョンとして保存する。
 * 初めて生成したときに、手続き中（onboarding）の利用者を active にする。
 */
export const POST = withErrorHandling(async (request: Request) => {
  const { user, supabase } = await requireRequestAuth(request);
  await enforceRateLimit(supabase, "agentGenerate");

  const state = await loadOnboardingState(supabase, user.id);
  if (!state) throw new HttpError("not_found");
  if (!isInServiceFlow(state.profile) || state.profile.questionnaire_completed_at === null) {
    throw new HttpError("precondition_failed", "先に質問票の回答を終えてください。");
  }

  const result = await callWorker<{ persona: Persona }>("/internal/persona/generate", {
    user_id: user.id,
  });

  if (state.profile.status === "onboarding") {
    const admin = createSupabaseAdminClient();
    const { error } = await admin
      .from("profiles")
      .update({ status: "active" })
      .eq("user_id", user.id)
      .eq("status", "onboarding");
    if (error) throw error;
  }

  const after = await loadOnboardingState(supabase, user.id);
  return jsonResponse<AgentGenerateResponse>({
    persona: result.persona,
    next: after ? resolveNextPath(after) : "/onboarding",
  });
});
