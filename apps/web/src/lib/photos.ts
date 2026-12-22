import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  PHOTO_URL_SECONDS,
  STORAGE_BUCKETS,
  createSignedUrlCache,
  type Database,
} from "@sakini/shared";

type Client = SupabaseClient<Database>;

/** 署名付きURLを数分だけ使い回し、同じ写真を読み直さないようにする（設計判断 240） */
const signWithCache = createSignedUrlCache();

function sign(supabase: Client, paths: string[]): Promise<Map<string, string>> {
  return signWithCache(paths, async (missing) => {
    const { data } = await supabase.storage
      .from(STORAGE_BUCKETS.photos)
      .createSignedUrls(missing, PHOTO_URL_SECONDS);
    return new Map(
      (data ?? []).flatMap((s) => (s.path && s.signedUrl ? [[s.path, s.signedUrl] as const] : [])),
    );
  });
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

/**
 * 利用者ごとの丸い顔写真（設計判断 240）。承認のときに作った小さな写し（数KBの data URL）を返し、
 * 写しのない写真（写しを作る前に承認した写真・審査待ちの自分の写真）だけ、元の写真の URL を返す。
 * 見える写真は RLS が決める（写しの範囲も写真と同じ）。
 */
export async function avatarPhotoUrls(
  supabase: Client,
  userIds: string[],
  { approvedOnly = true }: { approvedOnly?: boolean } = {},
): Promise<Map<string, string>> {
  const ids = [...new Set(userIds)];
  if (ids.length === 0) return new Map();
  let query = supabase
    .from("photos")
    .select("user_id, storage_path, photo_thumbnails(data_url)")
    .in("user_id", ids)
    .order("sort_order")
    .order("created_at");
  if (approvedOnly) query = query.eq("review_status", "approved");
  const { data } = await query;
  const result = new Map<string, string>();
  const paths = new Map<string, string>();
  for (const row of data ?? []) {
    if (result.has(row.user_id) || paths.has(row.user_id)) continue;
    if (row.photo_thumbnails) result.set(row.user_id, row.photo_thumbnails.data_url);
    else paths.set(row.user_id, row.storage_path);
  }
  const urls = await sign(supabase, [...paths.values()]);
  for (const [userId, path] of paths) {
    const url = urls.get(path);
    if (url) result.set(userId, url);
  }
  return result;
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
