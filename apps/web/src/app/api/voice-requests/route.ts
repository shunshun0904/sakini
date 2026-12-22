import { VOICE_REQUEST_TEXT, voiceRequestSchema, type OkResponse } from "@sakini/shared";
import { requireRequestAuth } from "@/lib/auth";
import { HttpError, jsonResponse, parseJsonBody, withErrorHandling } from "@/lib/http";
import { enforceRateLimit } from "@/lib/rate-limit";

/**
 * POST /api/voice-requests：「私らしくない」（設計判断 251）。自分のAIの発言に、「こう言ってほしい」を1行残す。
 * 自分の側の、見えている発言かどうかは、DB 関数 add_voice_request が本人の権限で確かめる。
 * あなたのAIへは、夜の日次バッチの前の作り直しで入る（ここでは作り直さない）
 */
export const POST = withErrorHandling(async (request: Request) => {
  const { supabase } = await requireRequestAuth(request);
  const body = await parseJsonBody(request, voiceRequestSchema);
  await enforceRateLimit(supabase, "voiceRequest");

  const { error } = await supabase.rpc("add_voice_request", {
    p_session_id: body.sessionId,
    p_turn: body.turn,
    p_request: body.request,
  });
  if (error) {
    if (error.code === "P0002") throw new HttpError("not_found", VOICE_REQUEST_TEXT.notFound);
    if (error.code === "22023") throw new HttpError("validation_error", VOICE_REQUEST_TEXT.tooLong);
    throw error;
  }
  return jsonResponse<OkResponse>({ ok: true }, 201);
});
