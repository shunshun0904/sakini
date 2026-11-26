import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import sharp from "sharp";
import { STORAGE_BUCKETS, type Database } from "@sakini/shared";

/**
 * 写真の位置情報などのメタデータ（EXIF・XMP・IPTC）を消す。
 * 先に EXIF の向きを画素に反映してから消すので、スマートフォンの写真が横倒しにならない。形式は元のまま。
 */
export async function stripPhotoMetadata(input: Buffer): Promise<Buffer> {
  return sharp(input).rotate().toBuffer();
}

/**
 * Storage の写真を、メタデータを消したものに置き換える（運営が承認するときに呼ぶ）。
 * お相手に表示する写真は必ず承認を通るので、ここで消せば撮影場所が伝わらない。
 * 消したあとの写真を返す（さがすのぼかした写真を作るのに使う。設計判断 122）。
 * admin は service role のクライアント。呼ぶ側で運営者であることを確かめる。
 */
export async function stripStoredPhotoMetadata(
  admin: SupabaseClient<Database>,
  storagePath: string,
): Promise<Buffer> {
  const bucket = admin.storage.from(STORAGE_BUCKETS.photos);
  const { data: blob, error: downloadError } = await bucket.download(storagePath);
  if (downloadError) throw downloadError;
  const stripped = await stripPhotoMetadata(Buffer.from(await blob.arrayBuffer()));
  const { error: uploadError } = await bucket.upload(storagePath, stripped, {
    contentType: blob.type || "image/jpeg",
    upsert: true,
  });
  if (uploadError) throw uploadError;
  return stripped;
}
