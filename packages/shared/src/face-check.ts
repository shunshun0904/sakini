/**
 * 顔認証（本人確認）。年齢確認の書類と一緒に、サーバーが指定したポーズの自撮りを提出してもらい、
 * 運営が「書類の写真と同じ人か」「指定のポーズか」を目視で照合する（Web・Expo・管理画面で共通）。
 * ポーズの種類は supabase/migrations/20261123210000_face_check.sql の selfie_challenges と合わせる。
 */
export const SELFIE_POSES = [
  { value: "peace", label: "ピースサインを顔の横に", mark: "✌️" },
  { value: "thumbs_up", label: "親指を立てて（グッドの形）顔の横に", mark: "👍" },
  { value: "open_palm", label: "手のひらを開いて顔の横に", mark: "✋" },
  { value: "index_up", label: "人差し指を1本立てて顔の横に", mark: "☝️" },
  { value: "point_cheek", label: "人差し指で自分のほおを指す", mark: "👉" },
] as const;

export type SelfiePose = (typeof SELFIE_POSES)[number]["value"];

export function isSelfiePose(value: unknown): value is SelfiePose {
  return typeof value === "string" && SELFIE_POSES.some((p) => p.value === value);
}

/** ポーズの説明（知らない値は null） */
export function selfiePoseOf(value: unknown): (typeof SELFIE_POSES)[number] | null {
  return SELFIE_POSES.find((p) => p.value === value) ?? null;
}

/** 自撮りの撮り方（画面に出す注意） */
export const SELFIE_TIPS = [
  "顔全体がはっきり写るように、正面から撮影してください",
  "帽子・マスク・サングラスは外してください",
  "加工アプリやフィルターは使わないでください",
  "ほかの人が写らないようにしてください",
] as const;
