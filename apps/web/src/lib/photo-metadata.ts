import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import sharp from "sharp";
import { STORAGE_BUCKETS, type Database } from "@sakini/shared";

/** お相手に見せる写真の長い辺（ピクセル）。スマートフォンの画面いっぱいに出しても粗くならない大きさ */
export const PHOTO_LONG_SIDE = 1440;
const PHOTO_QUALITY = 80;

/**
 * 写真を、お相手に見せる形に整える（設計判断 49・240）。
 * - 位置情報などのメタデータ（EXIF・XMP・IPTC）を消す。先に EXIF の向きを画素に反映するので、横倒しにならない
 * - 長い辺を 1440 までに縮め、JPEG にそろえる（最大10MBの元の写真を、そのまま配らない）。小さい写真は広げない
 */
export async function preparePhoto(input: Buffer): Promise<Buffer> {
  return sharp(input)
    .rotate()
    .resize(PHOTO_LONG_SIDE, PHOTO_LONG_SIDE, { fit: "inside", withoutEnlargement: true })
    .flatten({ background: "#ffffff" })
    .jpeg({ quality: PHOTO_QUALITY, mozjpeg: true })
    .toBuffer();
}

/**
 * Storage の写真を、整えたもの（メタデータなし・縮めた JPEG）に置き換える（運営が承認するときに呼ぶ）。
 * お相手に表示する写真は必ず承認を通るので、ここで消せば撮影場所が伝わらない。
 * 整えた写真を返す（ぼかした写真と顔写真の写しを作るのに使う。設計判断 122・240）。
 * admin は service role のクライアント。呼ぶ側で運営者であることを確かめる。
 */
export async function prepareStoredPhoto(
  admin: SupabaseClient<Database>,
  storagePath: string,
): Promise<Buffer> {
  const bucket = admin.storage.from(STORAGE_BUCKETS.photos);
  const { data: blob, error: downloadError } = await bucket.download(storagePath);
  if (downloadError) throw downloadError;
  const prepared = await preparePhoto(Buffer.from(await blob.arrayBuffer()));
  const { error: uploadError } = await bucket.upload(storagePath, prepared, {
    contentType: "image/jpeg",
    upsert: true,
  });
  if (uploadError) throw uploadError;
  return prepared;
}
