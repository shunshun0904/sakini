import { AGENT_LIMIT_TEXT, type AgentPreviewResponse } from "@sakini/shared";
import { requireRequestAuth } from "@/lib/auth";
import { HttpError, jsonResponse, withErrorHandling } from "@/lib/http";
import { loadOnboardingState } from "@/lib/onboarding";
import { enforceRateLimit, refundRateLimit } from "@/lib/rate-limit";
import { callWorker } from "@/lib/worker";

/**
 * POST /api/agent/preview：テスト相手とのサンプル会話を生成する（保存しない）。1日3回まで（設計判断 153）。
 * 作れなかった分（あなたのAIがまだない・ワーカーの不調や時間切れなど）は数えない（設計判断 166）
 */
export const POST = withErrorHandling(async (request: Request) => {
  const { user, supabase } = await requireRequestAuth(request);
  await enforceRateLimit(supabase, "agentPreview", AGENT_LIMIT_TEXT.previewLimited);

  try {
    const state = await loadOnboardingState(supabase, user.id);
    if (!state) throw new HttpError("not_found");
    if (!state.hasActivePersona) {
      throw new HttpError("precondition_failed", "先にあなたのAIを作成してください。");
    }

    const result = await callWorker<AgentPreviewResponse>("/internal/sessions/preview", {
      user_id: user.id,
    });
    return jsonResponse<AgentPreviewResponse>(result);
  } catch (error) {
    await refundRateLimit("agentPreview", user.id);
    throw error;
  }
});
