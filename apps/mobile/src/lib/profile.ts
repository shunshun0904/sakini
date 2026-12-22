import {
  MAX_PHOTOS,
  STORAGE_BUCKETS,
  type AnswerValue,
  type Answers,
  type ReviewStatus,
} from "@sakini/shared";
import { IMAGE_MAX_SIDE, prepareJpeg, uploadJpeg } from "./images";
import type { LoadedState } from "./onboarding";
import { loadServiceArea } from "./registration";
import type { AppSupabase } from "./supabase";

/** 自分の写真（運営の確認の状態つき） */
export type OwnPhoto = {
  id: string;
  storagePath: string;
  reviewStatus: ReviewStatus;
  signedUrl: string | null;
};

/** 質問票の画面（Web の /onboarding/profile と同じ中身） */
export type ProfileData = {
  answers: Answers;
  photos: OwnPhoto[];
  serviceArea: string[];
  /** 住んでいる都道府県（お相手の居住地の初期値と、まとめて選ぶときの起点） */
  homePrefecture: string | null;
  /** 質問票を答え終えている（登録のあとの直し） */
  alreadyCompleted: boolean;
};

/** 自分の写真の署名付きURLの有効期間（Web の質問票の画面と同じ1時間） */
const OWN_PHOTO_URL_SECONDS = 60 * 60;

export async function loadProfileData(
  supabase: AppSupabase,
  userId: string,
  state: LoadedState,
): Promise<ProfileData> {
  const [answersResult, photosResult, serviceArea] = await Promise.all([
    supabase.from("questionnaire_answers").select("question_id, answer").eq("user_id", userId),
    supabase
      .from("photos")
      .select("id, storage_path, review_status")
      .eq("user_id", userId)
      .order("sort_order")
      .order("created_at"),
    loadServiceArea(supabase),
  ]);
  if (answersResult.error) throw answersResult.error;
  if (photosResult.error) throw photosResult.error;

  const rows = photosResult.data ?? [];
  const signed =
    rows.length > 0
      ? await supabase.storage.from(STORAGE_BUCKETS.photos).createSignedUrls(
          rows.map((p) => p.storage_path),
          OWN_PHOTO_URL_SECONDS,
        )
      : { data: [] };
  return {
    answers: Object.fromEntries(
      (answersResult.data ?? []).map((row) => [row.question_id, row.answer as AnswerValue]),
    ),
    photos: rows.map((row) => ({
      id: row.id,
      storagePath: row.storage_path,
      reviewStatus: row.review_status,
      signedUrl: signed.data?.find((s) => s.path === row.storage_path)?.signedUrl ?? null,
    })),
    serviceArea,
    homePrefecture: state.profile.prefecture,
    alreadyCompleted: state.profile.questionnaire_completed_at !== null,
  };
}

export type PhotoResult = { ok: true; photo: OwnPhoto } | { ok: false; message: string };

/**
 * 写真を足す（Web の photo-manager.tsx と同じ流れ）。JPEG に整えて本人のフォルダへ送り、photos に登録する。
 * 登録できなければ、送った画像を消す
 */
export async function addPhoto(
  supabase: AppSupabase,
  userId: string,
  uri: string,
  /** いま並んでいる写真（足す写真は、この後ろに並べる） */
  photos: readonly OwnPhoto[],
): Promise<PhotoResult> {
  let data: ArrayBuffer;
  try {
    data = await prepareJpeg(uri, IMAGE_MAX_SIDE.photo);
  } catch {
    return { ok: false, message: "画像を読み込めませんでした。別の写真を選んでください。" };
  }
  const path = await uploadJpeg(supabase, STORAGE_BUCKETS.photos, userId, data);
  if (!path) return { ok: false, message: "写真をアップロードできませんでした。" };

  // 削除で空いた番号を詰め、足す写真がいつも最後に並ぶようにする
  if (photos[0]) await makeFirstPhoto(supabase, photos[0].id);
  const { data: row, error } = await supabase
    .from("photos")
    .insert({ user_id: userId, storage_path: path, sort_order: photos.length })
    .select("id, storage_path, review_status")
    .single();
  if (error || !row) {
    await supabase.storage.from(STORAGE_BUCKETS.photos).remove([path]);
    return {
      ok: false,
      message:
        error?.hint === "photo_limit"
          ? `写真は${MAX_PHOTOS}枚までです。`
          : "写真を登録できませんでした。",
    };
  }
  const { data: signed } = await supabase.storage
    .from(STORAGE_BUCKETS.photos)
    .createSignedUrl(path, OWN_PHOTO_URL_SECONDS);
  return {
    ok: true,
    photo: {
      id: row.id,
      storagePath: row.storage_path,
      reviewStatus: row.review_status,
      signedUrl: signed?.signedUrl ?? null,
    },
  };
}

/** 自分の写真の1枚目を選ぶ（残りはいまの順のまま。設計判断 243） */
export async function makeFirstPhoto(supabase: AppSupabase, photoId: string): Promise<boolean> {
  const { error } = await supabase.rpc("set_first_photo", { p_photo_id: photoId });
  return !error;
}

/** 写真を消す（photos の行を消してから、画像を消す。Web と同じ順） */
export async function removePhoto(supabase: AppSupabase, photo: OwnPhoto): Promise<boolean> {
  const { error } = await supabase.from("photos").delete().eq("id", photo.id);
  if (error) return false;
  await supabase.storage.from(STORAGE_BUCKETS.photos).remove([photo.storagePath]);
  return true;
}
