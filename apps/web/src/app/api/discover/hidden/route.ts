import { discoverHideRequestSchema, type BlockListResponse, type OkResponse } from "@sakini/shared";
import { requireRequestAuth } from "@/lib/auth";
import { loadDiscoverHides } from "@/lib/blocks";
import { HttpError, jsonResponse, parseJsonBody, withErrorHandling } from "@/lib/http";
import { enforceRateLimit } from "@/lib/rate-limit";

/**
 * /api/discover/hidden：さがすで非表示（設計判断 182）。自分のさがすの一覧にその人を出さないだけで、相手の一覧と
 * 毎晩のAIマッチングは変えない。相手には知らせない。DB 関数が本人（auth.uid()）の分だけを扱う。
 *   POST 一覧に今出ている人を非表示にする（hide_discover_user。もう非表示なら、そのまま成功）
 *   GET  自分が非表示にした人（新しい順に200人まで）
 * 表示に戻すのは DELETE /api/discover/hidden/{userId}
 */
export const POST = withErrorHandling(async (request: Request) => {
  const { supabase } = await requireRequestAuth(request);
  const body = await parseJsonBody(request, discoverHideRequestSchema);
  await enforceRateLimit(supabase, "discoverHide");

  const { error } = await supabase.rpc("hide_discover_user", { p_target_id: body.userId });
  if (error) {
    if (error.code === "P0002") {
      throw new HttpError(
        "not_found",
        "この方は、いまは非表示にできません。一覧を更新してください。",
      );
    }
    throw error;
  }
  return jsonResponse<OkResponse>({ ok: true });
});

export const GET = withErrorHandling(async (request: Request) => {
  const { supabase } = await requireRequestAuth(request);
  return jsonResponse<BlockListResponse>({ items: await loadDiscoverHides(supabase) });
});
