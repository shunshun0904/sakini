import { blockRequestSchema, type OkResponse } from "@sakini/shared";
import { requireRequestAuth } from "@/lib/auth";
import { HttpError, jsonResponse, parseJsonBody, withErrorHandling } from "@/lib/http";
import { enforceRateLimit } from "@/lib/rate-limit";

/**
 * POST /api/blocks：ブロック。成立中のマッチを終了し、未回答の提案を期限切れにし、
 * 以後この2人をペアにしない（DB 関数 block_user が本人の権限で行う）。
 */
export const POST = withErrorHandling(async (request: Request) => {
  const { user, supabase } = await requireRequestAuth(request);
  const body = await parseJsonBody(request, blockRequestSchema);
  await enforceRateLimit("block", user.id);

  const { error } = await supabase.rpc("block_user", { p_blocked_id: body.blockedId });
  if (error) {
    if (error.code === "P0002" || error.code === "22023") {
      throw new HttpError("not_found", "この相手はブロックできません。");
    }
    throw error;
  }
  return jsonResponse<OkResponse>({ ok: true });
});
