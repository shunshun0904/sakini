import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import sharp from "sharp";
import { STORAGE_BUCKETS, redactError, type Database } from "@sakini/shared";

/**
 * さがすに出す、ぼかした写真（設計判断 122）。一覧には元の写真を送らず、長い辺が数十ピクセルの、
 * ぼかした写しだけを送る（はっきりした写真は、これまでどおりAIマッチングしてから）。
 * 写しは DB（photo_previews）に data URL で持つ（数百バイト〜数キロバイト）。写真を消すと一緒に消え、
 * 承認を外すと消える（DB のトリガー）。
 *
 * ここまで小さくすると、知らない人には顔が分からない。ただし、よく知っている人には雰囲気で分かる
 * ことがある（規約・プライバシーポリシーと、設定の「さがすに出る」の説明に書く）
 */

/** 写しの長い辺（ピクセル）と、ぼかしの強さ（ガウスぼかしのσ） */
export const PREVIEW_LONG_SIDE = 20;
const PREVIEW_BLUR_SIGMA = 1.2;

/** 写真から、ぼかした写しを作る（JPEG の data URL。メタデータは付けない） */
export async function makePhotoPreview(input: Buffer): Promise<string> {
  const jpeg = await sharp(input)
    .rotate()
    .resize(PREVIEW_LONG_SIDE, PREVIEW_LONG_SIDE, { fit: "inside" })
    .blur(PREVIEW_BLUR_SIGMA)
    .flatten({ background: "#ffffff" })
    .jpeg({ quality: 60 })
    .toBuffer();
  return `data:image/jpeg;base64,${jpeg.toString("base64")}`;
}

type AdminClient = SupabaseClient<Database>;

/** 写しを作って保存する。admin は service role のクライアント（呼ぶ側で権限を確かめる） */
export async function savePhotoPreview(
  admin: AdminClient,
  photoId: string,
  photo: Buffer,
): Promise<string> {
  const dataUrl = await makePhotoPreview(photo);
  const { error } = await admin
    .from("photo_previews")
    .upsert({ photo_id: photoId, data_url: dataUrl }, { onConflict: "photo_id" });
  if (error) throw error;
  return dataUrl;
}

/** 丸い顔写真の写しの一辺（ピクセル）。いちばん大きい顔写真（104）の約2倍 */
export const THUMBNAIL_SIDE = 192;

/**
 * 丸い顔写真に使う、小さな正方形の写しを作る（数KB。設計判断 240）。切り取り方は、画面の
 * object-fit: cover と同じ真ん中にする（写しのない写真と見え方が変わらない）
 */
export async function makePhotoThumbnail(input: Buffer): Promise<string> {
  const jpeg = await sharp(input)
    .rotate()
    .resize(THUMBNAIL_SIDE, THUMBNAIL_SIDE, { fit: "cover" })
    .flatten({ background: "#ffffff" })
    .jpeg({ quality: 72, mozjpeg: true })
    .toBuffer();
  return `data:image/jpeg;base64,${jpeg.toString("base64")}`;
}

/** 顔写真の写しを作って保存する。admin は service role のクライアント（呼ぶ側で権限を確かめる） */
export async function savePhotoThumbnail(
  admin: AdminClient,
  photoId: string,
  photo: Buffer,
): Promise<void> {
  const { error } = await admin
    .from("photo_thumbnails")
    .upsert(
      { photo_id: photoId, data_url: await makePhotoThumbnail(photo) },
      { onConflict: "photo_id" },
    );
  if (error) throw error;
}

/** 一度に作る写しの数（写真を読み込むので、少しずつにする） */
const CONCURRENCY = 4;

/**
 * 写しのない承認済みの写真について、写しを作る（この機能より前に承認した写真と、承認のときに
 * 作れなかった写真）。作れなかった写真は飛ばす（一覧では写真なしで出す）。写真の ID → 写しを返す。
 *
 * photoIds は、本人として呼んだ search_discover が返した ID だけを渡す（本人が一覧で見てよい人の写真）
 */
export async function ensurePhotoPreviews(
  admin: AdminClient,
  photoIds: readonly string[],
): Promise<Map<string, string>> {
  const result = new Map<string, string>();
  const ids = [...new Set(photoIds)];
  if (ids.length === 0) return result;
  const { data, error } = await admin
    .from("photos")
    .select("id, storage_path")
    .in("id", ids)
    .eq("review_status", "approved");
  if (error) throw error;

  const bucket = admin.storage.from(STORAGE_BUCKETS.photos);
  const rows = data ?? [];
  for (let start = 0; start < rows.length; start += CONCURRENCY) {
    await Promise.all(
      rows.slice(start, start + CONCURRENCY).map(async (row) => {
        try {
          const { data: blob, error: downloadError } = await bucket.download(row.storage_path);
          if (downloadError) throw downloadError;
          const photo = Buffer.from(await blob.arrayBuffer());
          result.set(row.id, await savePhotoPreview(admin, row.id, photo));
        } catch (previewError) {
          console.error("[photo-preview] failed to make a preview", redactError(previewError));
        }
      }),
    );
  }
  return result;
}
