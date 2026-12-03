import { blockRequestSchema, type BlockListResponse, type OkResponse } from "@sakini/shared";
import { requireRequestAuth } from "@/lib/auth";
import { loadBlocks } from "@/lib/blocks";
import { HttpError, jsonResponse, parseJsonBody, withErrorHandling } from "@/lib/http";
import { enforceRateLimit } from "@/lib/rate-limit";

/**
 * /api/blocks：ブロック（DB 関数が本人の権限で行う）。
 *   POST ブロック。成立中のマッチを終了し、未回答の提案を期限切れにし、以後この2人をペアにしない（block_user）。
 *        相手は、提案かマッチで関わった人と、さがすの一覧に今出ている人・さがすで非表示にした人・通報した人
 *        （設計判断 181）。相手には知らせない
 *   GET  自分がブロックした人（新しい順に200人まで。相手からのブロックは出さない。設計判断 181）
 * 解除は DELETE /api/blocks/{userId}
 */
export const POST = withErrorHandling(async (request: Request) => {
  const { supabase } = await requireRequestAuth(request);
  const body = await parseJsonBody(request, blockRequestSchema);
  await enforceRateLimit(supabase, "block");

  const { error } = await supabase.rpc("block_user", { p_blocked_id: body.blockedId });
  if (error) {
    if (error.code === "P0002" || error.code === "22023") {
      throw new HttpError("not_found", "この相手はブロックできません。");
    }
    throw error;
  }
  return jsonResponse<OkResponse>({ ok: true });
});

export const GET = withErrorHandling(async (request: Request) => {
  const { supabase } = await requireRequestAuth(request);
  return jsonResponse<BlockListResponse>({ items: await loadBlocks(supabase) });
});
