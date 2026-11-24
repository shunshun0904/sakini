import { MAX_UPLOAD_BYTES, buildUserObjectPath, type STORAGE_BUCKETS } from "@sakini/shared";
import { randomUUID } from "expo-crypto";
import { ImageManipulator, SaveFormat } from "expo-image-manipulator";
import * as ImagePicker from "expo-image-picker";
import { base64ToArrayBuffer } from "./base64";
import type { AppSupabase } from "./supabase";

/** 撮った・選んだ画像（端末の中の場所。送る前に prepareJpeg で整える） */
export type PickedImage = { uri: string; width: number; height: number };

export type PickResult =
  | { status: "picked"; image: PickedImage }
  | { status: "canceled" }
  /** カメラの使用が許可されていない。canAskAgain が false なら、端末の設定から許可してもらう */
  | { status: "denied"; canAskAgain: boolean };

/** 送る画像の長い辺の上限。書類は文字が読めるように大きめにする */
export const IMAGE_MAX_SIDE = {
  document: 2400,
  selfie: 1600,
  photo: 1600,
} as const;

function toPickResult(result: ImagePicker.ImagePickerResult): PickResult {
  const asset = result.canceled ? undefined : result.assets[0];
  if (!asset) return { status: "canceled" };
  return { status: "picked", image: { uri: asset.uri, width: asset.width, height: asset.height } };
}

/**
 * カメラで撮る。自撮りは前のカメラで開く（Android は、端末のカメラアプリによっては後ろのカメラで開く）。
 * カメラの使用は、撮るときに初めて許可を求める。
 */
export async function takePhoto(facing: "front" | "back"): Promise<PickResult> {
  const permission = await ImagePicker.requestCameraPermissionsAsync();
  if (!permission.granted) return { status: "denied", canAskAgain: permission.canAskAgain };
  const result = await ImagePicker.launchCameraAsync({
    mediaTypes: ["images"],
    cameraType: facing === "front" ? ImagePicker.CameraType.front : ImagePicker.CameraType.back,
    quality: 1,
  });
  return toPickResult(result);
}

/**
 * 端末の写真から選ぶ。Android は端末の写真選択の画面を使うので、写真の権限（READ_MEDIA_IMAGES）はいらない
 * （Google Play の写真と動画の権限のポリシー：たまにしか選ばないアプリは、端末の写真選択を使う）。
 */
export async function chooseFromLibrary(): Promise<PickResult> {
  const result = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ["images"], quality: 1 });
  return toPickResult(result);
}

/**
 * 送る前に整える：長い辺を maxSide 以下に縮め（読み込むときに縮めるので、大きな写真でもメモリを使いすぎない）、
 * JPEG にする。向きは画素に反映し、位置情報などのメタデータは書き出さない。
 */
export async function prepareJpeg(uri: string, maxSide: number): Promise<ArrayBuffer> {
  const context = ImageManipulator.manipulate(uri, { maxWidth: maxSide, maxHeight: maxSide });
  try {
    const image = await context.renderAsync();
    try {
      const saved = await image.saveAsync({
        format: SaveFormat.JPEG,
        compress: 0.85,
        base64: true,
      });
      if (!saved.base64) throw new Error("画像のデータを読めませんでした");
      return base64ToArrayBuffer(saved.base64);
    } finally {
      image.release();
    }
  } finally {
    context.release();
  }
}

type Bucket = (typeof STORAGE_BUCKETS)[keyof typeof STORAGE_BUCKETS];

/**
 * 本人のフォルダ（"<user_id>/…"）へ JPEG を送り、パスを返す。送れなかったら null。
 * 非公開のバケットに RLS 付きで直接書く（Web と同じ。設計判断 6）
 */
export async function uploadJpeg(
  supabase: AppSupabase,
  bucket: Bucket,
  userId: string,
  data: ArrayBuffer,
): Promise<string | null> {
  if (data.byteLength === 0 || data.byteLength > MAX_UPLOAD_BYTES) return null;
  const path = buildUserObjectPath(userId, randomUUID(), "image/jpeg");
  const { error } = await supabase.storage
    .from(bucket)
    .upload(path, data, { contentType: "image/jpeg", upsert: false });
  return error ? null : path;
}
