import type { ProposalStatus } from "./constants/labels";

/**
 * マッチ提案の表示（Web と Expo で共通）。
 * 相手の回答は利用者に見せない（見送られたことが分からないよう、期限までは「相手の回答待ち」とする）。
 */
export type ProposalView =
  | "awaiting_you" // あなたの回答待ち
  | "awaiting_partner" // あなたは「会ってみたい」と答え、相手の回答を待っている
  | "matched" // マッチ成立
  | "not_matched" // 期限までにマッチが成立しなかった
  | "declined" // あなたが見送った
  | "expired"; // 回答しないまま期限が過ぎた

export function proposalView(
  proposal: { status: ProposalStatus; expiresAt: string; matchId: string | null },
  now: Date = new Date(),
): ProposalView {
  if (proposal.matchId) return "matched";
  const expired = new Date(proposal.expiresAt).getTime() <= now.getTime();
  switch (proposal.status) {
    case "pending":
      return expired ? "expired" : "awaiting_you";
    case "accepted":
      return expired ? "not_matched" : "awaiting_partner";
    case "declined":
      return "declined";
    case "expired":
      return "expired";
  }
}

export const PROPOSAL_VIEW_LABELS: Record<ProposalView, string> = {
  awaiting_you: "回答待ち",
  awaiting_partner: "相手の回答待ち",
  matched: "マッチ成立",
  not_matched: "今回は成立しませんでした",
  declined: "見送りました",
  expired: "期限切れ",
};
