import {
  AGENT_LIMIT_TEXT,
  isInServiceFlow,
  resolveNextPath,
  type AgentGenerateResponse,
  type Persona,
} from "@sakini/shared";
import { requireRequestAuth } from "@/lib/auth";
import { HttpError, jsonResponse, withErrorHandling } from "@/lib/http";
import { loadOnboardingState } from "@/lib/onboarding";
import { consumeRateLimit, enforceRateLimit } from "@/lib/rate-limit";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { callWorker } from "@/lib/worker";

/**
 * POST /api/agent/generate：ワーカーで質問票からペルソナを生成し、新バージョンとして保存する。
 * 初めて生成したときに、手続き中（onboarding）の利用者を active にする。
 * 初めて作るときも含めて、1日3回まで（設計判断 153）。作り直しは、試す前に数える。初めて作るときは、
 * できたときだけ数える（Claude が止まっていて続けて失敗しても、登録が1日止まらないように。試す回数は
 * 別に agentCreate で数える。夜の処理は、あなたのAIがまだない人には作らない）。
 */
export const POST = withErrorHandling(async (request: Request) => {
  const { user, supabase } = await requireRequestAuth(request);

  const state = await loadOnboardingState(supabase, user.id);
  if (!state) throw new HttpError("not_found");
  if (!isInServiceFlow(state.profile) || state.profile.questionnaire_completed_at === null) {
    throw new HttpError("precondition_failed", "先に質問票の回答を終えてください。");
  }

  const firstTime = !state.hasActivePersona;
  if (firstTime) {
    await enforceRateLimit(supabase, "agentCreate");
  } else {
    await enforceRateLimit(supabase, "agentGenerate", AGENT_LIMIT_TEXT.regenerateLimited);
  }

  const result = await callWorker<{ persona: Persona }>("/internal/persona/generate", {
    user_id: user.id,
  });
  if (firstTime) {
    // 初めて作れた分を、1日3回の分に数える（数えられなくても、作れたことは返す）
    await consumeRateLimit(supabase, "agentGenerate").catch((error: unknown) => {
      console.error("[agent/generate] failed to count the first persona", error);
    });
  }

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
