import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { BlockListItem, Database } from "@sakini/shared";

/**
 * ブロックした人と、さがすで非表示にした人の一覧を読む（設計判断 181）。API（GET /api/blocks・
 * GET /api/discover/hidden）と画面（/settings/blocks）で使う。
 * supabase は本人のクライアント（RLS 付き）。DB 関数が本人（auth.uid()）の分だけを、新しい順に200人まで返す
 * （退会した人は出さない。相手からのブロックや非表示は出さない）
 */
type UserClient = SupabaseClient<Database>;

/** 自分がブロックした人 */
export async function loadBlocks(supabase: UserClient): Promise<BlockListItem[]> {
  const { data, error } = await supabase.rpc("list_my_blocks");
  if (error) throw error;
  return (data ?? []).map((row) => ({
    userId: row.user_id,
    displayName: row.display_name ?? null,
    createdAt: row.blocked_at,
  }));
}

/** 自分がさがすで非表示にした人 */
export async function loadDiscoverHides(supabase: UserClient): Promise<BlockListItem[]> {
  const { data, error } = await supabase.rpc("list_my_discover_hides");
  if (error) throw error;
  return (data ?? []).map((row) => ({
    userId: row.user_id,
    displayName: row.display_name ?? null,
    createdAt: row.hidden_at,
  }));
}
