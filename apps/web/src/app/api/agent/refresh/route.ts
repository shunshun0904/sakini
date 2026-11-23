import { isInServiceFlow, type AgentRefreshResponse, type Persona } from "@sakini/shared";
import { requireRequestAuth } from "@/lib/auth";
import { HttpError, jsonResponse, withErrorHandling } from "@/lib/http";
import { loadOnboardingState } from "@/lib/onboarding";
import { enforceRateLimit } from "@/lib/rate-limit";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { callWorker } from "@/lib/worker";

/**
 * POST /api/agent/refresh：質問票の編集を終えたときに呼ぶ。
 * 回答があなたのAI（ペルソナ）より新しければ、ワーカーで作り直す（変わっていなければ何もしない）。
 * 途中で閉じた人の分は、日次バッチが会話の前にまとめて作り直す。
 */
export const POST = withErrorHandling(async (request: Request) => {
  const { user, supabase } = await requireRequestAuth(request);

  const state = await loadOnboardingState(supabase, user.id);
  if (!state) throw new HttpError("not_found");
  if (!isInServiceFlow(state.profile) || state.profile.questionnaire_completed_at === null) {
    throw new HttpError("precondition_failed", "先に質問票の回答を終えてください。");
  }

  // 本人であることを確かめた後に、service role で「あなたのAIが古いか」を確かめる
  const admin = createSupabaseAdminClient();
  const { data: stale, error } = await admin.rpc("persona_is_stale", { p_user_id: user.id });
  if (error) throw error;
  if (!stale) return jsonResponse<AgentRefreshResponse>({ refreshed: false });

  await enforceRateLimit("agentGenerate", user.id);
  await callWorker<{ persona: Persona }>("/internal/persona/generate", { user_id: user.id });
  return jsonResponse<AgentRefreshResponse>({ refreshed: true });
});
