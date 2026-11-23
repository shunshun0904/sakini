import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { STORAGE_BUCKETS, type Database } from "@sakini/shared";

type Client = SupabaseClient<Database>;

async function sign(supabase: Client, paths: string[]): Promise<Map<string, string>> {
  if (paths.length === 0) return new Map();
  const { data } = await supabase.storage.from(STORAGE_BUCKETS.photos).createSignedUrls(paths, 600);
  return new Map(
    (data ?? []).flatMap((s) => (s.path && s.signedUrl ? [[s.path, s.signedUrl] as const] : [])),
  );
}

/**
 * 利用者ごとの1枚目の写真の署名付きURL。見える写真は RLS が決める
 * （自分の写真と、提案中・マッチング中のお相手の承認済みの写真）。
 */
export async function firstPhotoUrls(
  supabase: Client,
  userIds: string[],
  { approvedOnly = true }: { approvedOnly?: boolean } = {},
): Promise<Map<string, string>> {
  const ids = [...new Set(userIds)];
  if (ids.length === 0) return new Map();
  let query = supabase
    .from("photos")
    .select("user_id, storage_path")
    .in("user_id", ids)
    .order("sort_order")
    .order("created_at");
  if (approvedOnly) query = query.eq("review_status", "approved");
  const { data } = await query;
  const first = new Map<string, string>();
  for (const row of data ?? [])
    if (!first.has(row.user_id)) first.set(row.user_id, row.storage_path);
  const urls = await sign(supabase, [...first.values()]);
  return new Map(
    [...first].flatMap(([userId, path]) => {
      const url = urls.get(path);
      return url ? [[userId, url] as const] : [];
    }),
  );
}

/** 1人の承認済みの写真（プロフィールの画面） */
export async function approvedPhotoUrls(
  supabase: Client,
  userId: string,
  limit = 6,
): Promise<string[]> {
  const { data } = await supabase
    .from("photos")
    .select("storage_path")
    .eq("user_id", userId)
    .eq("review_status", "approved")
    .order("sort_order")
    .order("created_at")
    .limit(limit);
  const paths = (data ?? []).map((p) => p.storage_path);
  const urls = await sign(supabase, paths);
  return paths.flatMap((p) => (urls.get(p) ? [urls.get(p) as string] : []));
}
