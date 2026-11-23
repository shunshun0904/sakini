"use client";

import { useState } from "react";
import {
  MAX_PHOTOS,
  MAX_UPLOAD_BYTES,
  PHOTO_MIME_TYPES,
  REVIEW_STATUS_LABELS,
  STORAGE_BUCKETS,
  buildUserObjectPath,
  type ReviewStatus,
} from "@sakini/shared";
import { Alert } from "@/components/ui/alert";
import { Spinner } from "@/components/ui/button";
import { getSupabaseBrowserClient } from "@/lib/supabase/browser";

export type OwnPhoto = {
  id: string;
  storagePath: string;
  reviewStatus: ReviewStatus;
  signedUrl: string | null;
};

const STATUS_TONE: Record<ReviewStatus, string> = {
  pending: "bg-warn-soft text-warn",
  approved: "bg-ok-soft text-ok",
  rejected: "bg-danger-soft text-danger",
};

/** 本人の写真の一覧・追加・削除（Storage と photos テーブルへ RLS 付きで直接書く） */
export function PhotoManager({
  userId,
  initialPhotos,
  onChange,
}: {
  userId: string;
  initialPhotos: OwnPhoto[];
  /** 写真を追加・削除したときに、新しい一覧を受け取る（女性の顔写真の必須の判定に使う） */
  onChange?: (photos: OwnPhoto[]) => void;
}) {
  const [photos, setPhotos] = useState(initialPhotos);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function upload(file: File) {
    setError(null);
    if (!(PHOTO_MIME_TYPES as readonly string[]).includes(file.type)) {
      setError("JPEG・PNG・WebP の画像を選んでください。");
      return;
    }
    if (file.size > MAX_UPLOAD_BYTES) {
      setError("画像が大きすぎます（10MBまで）。");
      return;
    }
    setBusy(true);
    const supabase = getSupabaseBrowserClient();
    const path = buildUserObjectPath(userId, crypto.randomUUID(), file.type);
    const { error: uploadError } = await supabase.storage
      .from(STORAGE_BUCKETS.photos)
      .upload(path, file, { contentType: file.type, upsert: false });
    if (uploadError) {
      setError("写真をアップロードできませんでした。");
      setBusy(false);
      return;
    }
    const { data, error: insertError } = await supabase
      .from("photos")
      .insert({ user_id: userId, storage_path: path, sort_order: photos.length })
      .select("id, storage_path, review_status")
      .single();
    if (insertError || !data) {
      await supabase.storage.from(STORAGE_BUCKETS.photos).remove([path]);
      setError(
        insertError?.hint === "photo_limit"
          ? `写真は${MAX_PHOTOS}枚までです。`
          : "写真を登録できませんでした。",
      );
      setBusy(false);
      return;
    }
    const { data: signed } = await supabase.storage
      .from(STORAGE_BUCKETS.photos)
      .createSignedUrl(path, 60 * 60);
    const next = [
      ...photos,
      {
        id: data.id,
        storagePath: data.storage_path,
        reviewStatus: data.review_status,
        signedUrl: signed?.signedUrl ?? null,
      },
    ];
    setPhotos(next);
    onChange?.(next);
    setBusy(false);
  }

  async function remove(photo: OwnPhoto) {
    setError(null);
    setBusy(true);
    const supabase = getSupabaseBrowserClient();
    const { error: deleteError } = await supabase.from("photos").delete().eq("id", photo.id);
    if (deleteError) {
      setError("削除できませんでした。");
      setBusy(false);
      return;
    }
    await supabase.storage.from(STORAGE_BUCKETS.photos).remove([photo.storagePath]);
    const next = photos.filter((p) => p.id !== photo.id);
    setPhotos(next);
    onChange?.(next);
    setBusy(false);
  }

  return (
    <div className="space-y-4">
      {photos.length > 0 ? (
        <ul className="grid grid-cols-3 gap-3">
          {photos.map((photo) => (
            <li key={photo.id} className="space-y-1">
              <div className="aspect-square overflow-hidden rounded-xl bg-line">
                {photo.signedUrl ? (
                  // 署名URLの画像は最適化サーバーを通さない
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={photo.signedUrl}
                    alt="プロフィール写真"
                    className="size-full object-cover"
                  />
                ) : null}
              </div>
              <span
                className={`inline-block rounded-full px-2 text-xs ${STATUS_TONE[photo.reviewStatus]}`}
              >
                {REVIEW_STATUS_LABELS[photo.reviewStatus]}
              </span>
              <button
                type="button"
                onClick={() => remove(photo)}
                disabled={busy}
                className="block text-xs text-muted underline"
              >
                削除
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-muted">まだ写真はありません。</p>
      )}

      {photos.length < MAX_PHOTOS ? (
        <label className="flex min-h-12 cursor-pointer items-center justify-center gap-2 rounded-full border border-dashed border-brand px-4 font-bold text-brand-strong">
          {busy ? <Spinner /> : null}
          写真を追加する
          <input
            type="file"
            accept={PHOTO_MIME_TYPES.join(",")}
            className="sr-only"
            disabled={busy}
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = "";
              if (file) void upload(file);
            }}
          />
        </label>
      ) : null}
      {error ? <Alert tone="danger">{error}</Alert> : null}
    </div>
  );
}
