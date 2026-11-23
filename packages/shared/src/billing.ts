import type { Gender } from "./constants/labels";

/**
 * 料金のきまり。AIどうしの会話、お相手の紹介、いいね、マッチングは誰でも無料。
 * マッチング後のメッセージは、女性は無料（顔写真が必須）、それ以外は有料会員（月額）から。
 */
export function messagingIsFree(gender: Gender | null | undefined): boolean {
  return gender === "female";
}

/** 女性は顔写真が必須（運営が承認するまで、お相手探しの対象にしない） */
export function photoRequired(gender: Gender | null | undefined): boolean {
  return gender === "female";
}

/** messaging_access() の理由 */
export type MessagingAccessReason = "female" | "subscribed" | "none";
