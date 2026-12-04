import type { Database } from "../database.types";

type Enums = Database["public"]["Enums"];

export type ProfileStatus = Enums["profile_status"];
export type Gender = Enums["gender"];
export type ReviewStatus = Enums["review_status"];
export type DocumentType = Enums["document_type"];
export type ProposalStatus = Enums["proposal_status"];
export type MatchStatus = Enums["match_status"];
export type SessionStatus = Enums["session_status"];

/**
 * 年齢確認に使える書類。マイナンバーカードは表面のみ（個人番号は受け取らない）。
 * side は撮ってもらう所、skip は要らない所で、撮影の案内（age.ts の documentImageHelp）に使う。
 * 法律（施行規則 第5条第1項第1号）が求めるのは、生年月日・書類の名称・発行者の名称が書かれた部分だけで、
 * どの書類も1枚に収まる（設計判断 167）。
 * 在留カードの選択肢は、特別永住者証明書もまとめる（どちらも表面だけ。DB の値は residence_card のまま。設計判断 184）
 */
export const DOCUMENT_TYPES: readonly {
  value: DocumentType;
  label: string;
  note?: string;
  side: string;
  skip: string;
}[] = [
  { value: "drivers_license", label: "運転免許証", side: "表面", skip: "裏面" },
  {
    value: "my_number_card",
    label: "マイナンバーカード（表面のみ）",
    note: "裏面（個人番号）は撮影しないでください",
    side: "表面",
    skip: "裏面",
  },
  { value: "passport", label: "パスポート", side: "顔写真のページ", skip: "ほかのページ" },
  {
    value: "residence_card",
    label: "在留カード・特別永住者証明書",
    side: "表面",
    skip: "裏面",
  },
];

export const DOCUMENT_TYPE_VALUES = DOCUMENT_TYPES.map((d) => d.value) as [
  DocumentType,
  ...DocumentType[],
];

export function documentTypeLabel(value: DocumentType): string {
  return DOCUMENT_TYPES.find((d) => d.value === value)?.label ?? value;
}

export const GENDERS: readonly { value: Gender; label: string }[] = [
  { value: "female", label: "女性" },
  { value: "male", label: "男性" },
  { value: "other", label: "その他" },
];

export const GENDER_VALUES = GENDERS.map((g) => g.value) as [Gender, ...Gender[]];

export function genderLabel(value: Gender | null | undefined): string {
  return GENDERS.find((g) => g.value === value)?.label ?? "未設定";
}

export const REVIEW_STATUS_LABELS: Record<ReviewStatus, string> = {
  pending: "審査待ち",
  approved: "承認",
  rejected: "却下",
};

export const PROFILE_STATUS_LABELS: Record<ProfileStatus, string> = {
  onboarding: "登録手続き中",
  waitlisted: "待機リスト",
  active: "利用中",
  paused: "一時停止中",
  banned: "利用停止",
  deleted: "退会済み",
};
