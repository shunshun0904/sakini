import type { ProposalStatus } from "./constants/labels";

/**
 * AIマッチング（お相手の紹介）の表示（Web と Expo で共通）。
 * 相手の回答は利用者に見せない（見送られたことが分からないよう、期限までは「相手の回答待ち」とする）。
 */
export type ProposalView =
  | "awaiting_you" // あなたの回答待ち
  | "awaiting_partner" // あなたは「いいね」し、相手の回答を待っている
  | "matched" // 本マッチングが成立した
  | "ended" // 本マッチングが終了した（どちらかのブロック、利用停止など）
  | "not_matched" // 期限までに本マッチングが成立しなかった
  | "declined" // あなたが見送った
  | "expired"; // 回答しないまま期限が過ぎた

export function proposalView(
  proposal: {
    status: ProposalStatus;
    expiresAt: string;
    matchId: string | null;
    /** 本マッチングの状態（終了していれば "closed"） */
    matchStatus?: "active" | "closed" | null;
  },
  now: Date = new Date(),
): ProposalView {
  if (proposal.matchId) return proposal.matchStatus === "closed" ? "ended" : "matched";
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
  awaiting_you: "新着",
  awaiting_partner: "いいね済み",
  matched: "本マッチング",
  ended: "終了",
  not_matched: "成立しませんでした",
  declined: "見送りました",
  expired: "期限切れ",
};
