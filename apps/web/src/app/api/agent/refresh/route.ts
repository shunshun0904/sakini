import { isInServiceFlow, type AgentRefreshResponse, type Persona } from "@sakini/shared";
import { requireRequestAuth } from "@/lib/auth";
import { HttpError, jsonResponse, withErrorHandling } from "@/lib/http";
import { loadOnboardingState } from "@/lib/onboarding";
import { consumeRateLimit } from "@/lib/rate-limit";
import { callWorker } from "@/lib/worker";

/**
 * POST /api/agent/refresh：質問票の編集を終えたときに呼ぶ。
 * 回答があなたのAI（ペルソナ）より新しければ、ワーカーで作り直す（変わっていなければ何もしない）。
 * すぐの作り直しは1日3回まで（設計判断 153）。上限に当たったときと、途中で閉じた人の分は、
 * 夜の処理（日次バッチ）がまとめて作り直す（上限に当たったときは deferred を返し、画面がそう伝える）。
 */
export const POST = withErrorHandling(async (request: Request) => {
  const { user, supabase } = await requireRequestAuth(request);

  const state = await loadOnboardingState(supabase, user.id);
  if (!state) throw new HttpError("not_found");
  if (!isInServiceFlow(state.profile) || state.profile.questionnaire_completed_at === null) {
    throw new HttpError("precondition_failed", "先に質問票の回答を終えてください。");
  }

  // あなたのAIが質問票の回答より古いか（DB の persona_is_stale と同じ決まり）。本人の行なので、本人のクライアントで読む。
  // 日時は DB の値をそのまま比べる（ミリ秒より細かい違いも落とさない）
  const answersUpdatedAt = state.profileRow.answers_updated_at;
  if (!answersUpdatedAt) return jsonResponse<AgentRefreshResponse>({ refreshed: false });
  const { data: stalePersona, error } = await supabase
    .from("agent_personas")
    .select("id")
    .eq("user_id", user.id)
    .eq("is_active", true)
    .lt("created_at", answersUpdatedAt)
    .limit(1)
    .maybeSingle();
  if (error) throw error;
  if (!stalePersona) return jsonResponse<AgentRefreshResponse>({ refreshed: false });

  if (!(await consumeRateLimit(supabase, "agentGenerate"))) {
    return jsonResponse<AgentRefreshResponse>({ refreshed: false, deferred: true });
  }
  await callWorker<{ persona: Persona }>("/internal/persona/generate", { user_id: user.id });
  return jsonResponse<AgentRefreshResponse>({ refreshed: true });
});
