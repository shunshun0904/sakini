/**
 * Storage のバケットとファイルの制約。値はマイグレーション（20261123000005_storage.sql）と合わせる。
 */
export const STORAGE_BUCKETS = {
  idDocuments: "id-documents",
  photos: "photos",
} as const;

export const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;

export const ID_DOCUMENT_MIME_TYPES = [
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/heic",
  "image/heif",
] as const;

export const PHOTO_MIME_TYPES = ["image/jpeg", "image/png", "image/webp"] as const;

export const MAX_PHOTOS = 6;

const EXTENSION_BY_MIME: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "image/heic": "heic",
  "image/heif": "heif",
};

export function extensionForMime(mime: string): string | undefined {
  return EXTENSION_BY_MIME[mime];
}

/**
 * 利用者ごとのフォルダに置くオブジェクトのパス（"<user_id>/<random>.<ext>"）。
 * RLS は先頭のフォルダ名が auth.uid() と一致するときだけ書き込みを許す。
 */
export function buildUserObjectPath(userId: string, randomId: string, mime: string): string {
  const ext = extensionForMime(mime);
  if (!ext) throw new Error(`unsupported mime type: ${mime}`);
  return `${userId}/${randomId}.${ext}`;
}

/** パスが利用者自身のフォルダのものか */
export function isOwnObjectPath(userId: string, path: string): boolean {
  const prefix = `${userId}/`;
  return (
    path.startsWith(prefix) &&
    path.length > prefix.length &&
    !path.slice(prefix.length).includes("/")
  );
}
