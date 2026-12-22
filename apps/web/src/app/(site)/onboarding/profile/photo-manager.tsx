"use client";

import { useRef, useState } from "react";
import {
  MAX_PHOTOS,
  MAX_UPLOAD_BYTES,
  OWN_PHOTO_TEXT,
  PHOTO_MIME_TYPES,
  REVIEW_STATUS_LABELS,
  STORAGE_BUCKETS,
  buildUserObjectPath,
  withFirstPhoto,
  type ReviewStatus,
} from "@sakini/shared";
import { Alert } from "@/components/ui/alert";
import { Button, Spinner } from "@/components/ui/button";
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

/** 本人の写真の一覧・追加・1枚目の選択・削除（Storage と photos テーブルへ RLS 付きで直接書く） */
export function PhotoManager({
  userId,
  initialPhotos,
  onChange,
}: {
  userId: string;
  initialPhotos: OwnPhoto[];
  /** 写真を追加・削除したり、並びを変えたりしたときに、新しい一覧を受け取る（写真の枚数の表示に使う） */
  onChange?: (photos: OwnPhoto[]) => void;
}) {
  const [photos, setPhotos] = useState(initialPhotos);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  /** 削除してよいかを確かめている写真 */
  const [confirming, setConfirming] = useState<string | null>(null);
  const addRef = useRef<HTMLInputElement>(null);
  const confirmingIndex = photos.findIndex((p) => p.id === confirming);
  const confirmingPhoto = photos[confirmingIndex];

  function update(next: OwnPhoto[]) {
    setPhotos(next);
    onChange?.(next);
  }

  async function makeFirst(photo: OwnPhoto) {
    setError(null);
    setBusy(true);
    const { error: orderError } = await getSupabaseBrowserClient().rpc("set_first_photo", {
      p_photo_id: photo.id,
    });
    if (orderError) setError(OWN_PHOTO_TEXT.makeFirstFailed);
    else update(withFirstPhoto(photos, photo.id));
    setBusy(false);
  }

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
    // 削除で空いた番号を詰め、足す写真がいつも最後に並ぶようにする
    if (photos[0]) await supabase.rpc("set_first_photo", { p_photo_id: photos[0].id });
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
    update([
      ...photos,
      {
        id: data.id,
        storagePath: data.storage_path,
        reviewStatus: data.review_status,
        signedUrl: signed?.signedUrl ?? null,
      },
    ]);
    setBusy(false);
  }

  async function remove(photo: OwnPhoto) {
    setError(null);
    setBusy(true);
    const supabase = getSupabaseBrowserClient();
    const { error: deleteError } = await supabase.from("photos").delete().eq("id", photo.id);
    if (deleteError) {
      setError(OWN_PHOTO_TEXT.removeFailed);
      setBusy(false);
      return;
    }
    await supabase.storage.from(STORAGE_BUCKETS.photos).remove([photo.storagePath]);
    update(photos.filter((p) => p.id !== photo.id));
    setConfirming(null);
    setBusy(false);
    // 押したボタンがなくなるので、操作の位置を写真を足すところへ移す
    addRef.current?.focus();
  }

  return (
    <div className="space-y-4">
      {photos.length > 0 ? (
        <ul className="grid grid-cols-3 gap-3">
          {photos.map((photo, index) => (
            <li key={photo.id} className="space-y-1">
              <div
                className={`relative aspect-square overflow-hidden rounded-xl bg-line ${
                  photo.id === confirming ? "ring-2 ring-danger" : ""
                }`}
              >
                {photo.signedUrl ? (
                  // 署名URLの画像は最適化サーバーを通さない
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={photo.signedUrl}
                    alt={`プロフィール写真 ${index + 1}`}
                    className="size-full object-cover"
                  />
                ) : null}
                {index === 0 ? (
                  <span className="absolute left-1.5 top-1.5 rounded-full bg-brand px-2 text-xs font-bold text-white">
                    {OWN_PHOTO_TEXT.first}
                  </span>
                ) : null}
              </div>
              <span
                className={`inline-block rounded-full px-2 text-xs ${STATUS_TONE[photo.reviewStatus]}`}
              >
                {REVIEW_STATUS_LABELS[photo.reviewStatus]}
              </span>
              {/* 承認されなかった写真は、お相手に出ないので選べない */}
              {index > 0 && photo.reviewStatus !== "rejected" ? (
                <button
                  type="button"
                  onClick={() => makeFirst(photo)}
                  disabled={busy}
                  aria-label={OWN_PHOTO_TEXT.makeFirstLabel(index + 1)}
                  className="block py-1 text-xs font-bold text-brand-strong underline"
                >
                  {OWN_PHOTO_TEXT.makeFirst}
                </button>
              ) : null}
              <button
                type="button"
                onClick={() => {
                  setError(null);
                  setConfirming(photo.id);
                }}
                disabled={busy}
                aria-label={OWN_PHOTO_TEXT.removeLabel(index + 1)}
                className="block py-1 text-xs text-muted underline"
              >
                {OWN_PHOTO_TEXT.remove}
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-muted">まだ写真はありません。</p>
      )}
      {photos.length > 1 ? <p className="text-xs text-muted">{OWN_PHOTO_TEXT.firstNote}</p> : null}
      {confirmingPhoto ? (
        <div
          key={confirmingPhoto.id}
          role="group"
          aria-labelledby="photo-remove-title"
          className="space-y-3 rounded-2xl border border-line p-4"
        >
          <p id="photo-remove-title" className="font-bold">
            {OWN_PHOTO_TEXT.confirm(confirmingIndex + 1)}
          </p>
          <p className="text-sm text-muted">{OWN_PHOTO_TEXT.confirmNote}</p>
          <div className="flex gap-3">
            {/* 開いたら、消さないほうに操作の位置を置く */}
            <Button
              type="button"
              variant="secondary"
              autoFocus
              disabled={busy}
              onClick={() => setConfirming(null)}
            >
              {OWN_PHOTO_TEXT.cancel}
            </Button>
            <Button
              type="button"
              variant="danger"
              disabled={busy}
              onClick={() => remove(confirmingPhoto)}
            >
              {OWN_PHOTO_TEXT.submit}
            </Button>
          </div>
        </div>
      ) : null}

      {photos.length < MAX_PHOTOS ? (
        <label className="flex min-h-12 cursor-pointer items-center justify-center gap-2 rounded-full border border-dashed border-brand px-4 font-bold text-brand-strong">
          {busy ? <Spinner /> : null}
          写真を追加する
          <input
            ref={addRef}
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
