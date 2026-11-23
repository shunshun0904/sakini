import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { STORAGE_BUCKETS, type Database } from "@sakini/shared";

const PAGE_SIZE = 100;

/**
 * 本人フォルダ（id-documents/<user_id>/）の書類と自撮りの画像を消す。
 * 申請が途中で失敗して、どの申請にも使われなかった画像も消す（「審査が終わりしだい削除」を守るため）。
 * before を渡すと、それより前に置かれた画像だけを消す（審査の後に出し直すために置かれた画像は残す）。
 * admin は service role のクライアント。呼ぶ側で運営者または本人であることを確かめる。
 */
export async function removeIdDocumentImages(
  admin: SupabaseClient<Database>,
  userId: string,
  before?: Date,
): Promise<boolean> {
  const bucket = admin.storage.from(STORAGE_BUCKETS.idDocuments);
  const paths: string[] = [];
  for (let offset = 0; ; offset += PAGE_SIZE) {
    const { data, error } = await bucket.list(userId, { limit: PAGE_SIZE, offset });
    if (error) {
      console.error("[id-documents] failed to list images", error);
      return false;
    }
    for (const object of data ?? []) {
      if (!object.id) continue; // フォルダは消さない
      if (before && object.created_at && new Date(object.created_at) > before) continue;
      paths.push(`${userId}/${object.name}`);
    }
    if (!data || data.length < PAGE_SIZE) break;
  }
  if (paths.length === 0) return true;
  const { error } = await bucket.remove(paths);
  if (error) {
    console.error("[id-documents] failed to remove images", error);
    return false;
  }
  return true;
}
