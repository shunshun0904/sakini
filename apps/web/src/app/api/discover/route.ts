import { discoverQuerySchema, type DiscoverResponse } from "@sakini/shared";
import { requireRequestAuth } from "@/lib/auth";
import { loadDiscover } from "@/lib/discover";
import { jsonResponse, parseSearchParams, withErrorHandling } from "@/lib/http";
import { enforceRateLimit } from "@/lib/rate-limit";

/**
 * GET /api/discover：さがすの一覧（設計判断 122）。?minAge=&maxAge=&prefecture=&page= で絞れる。
 * 一覧は毎晩のバッチが作った候補を、DB 関数 search_discover が今の状態（さがすに出ている・利用中・
 * ブロック・会話済みなど）で絞って返す。本人がさがすに出ていない・お休み中・一覧の準備中などは、
 * state で出し分ける（items は空）。写真は小さくぼかした写しだけを返し、元の写真は送らない。
 * 紹介文は、AI がまとめた人物像の冒頭だけ（本人が書いた自己紹介そのものは返さない）。
 */
export const GET = withErrorHandling(async (request: Request) => {
  const { user, supabase } = await requireRequestAuth(request);
  const query = parseSearchParams(request, discoverQuerySchema);
  await enforceRateLimit("discover", user.id);
  return jsonResponse<DiscoverResponse>(await loadDiscover(supabase, query));
});
