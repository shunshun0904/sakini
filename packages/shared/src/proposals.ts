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

/**
 * 相性の目安（設計判断 90）。2人の AI の判定の点数の平均（0〜1）を、整数の％にする。
 * 提案は双方の AI が OK のときだけ作られるので、ふつうは閾値（0.6）以上になる。値がなければ null
 */
export function compatibilityPercent(score: number | string | null | undefined): number | null {
  if (score === null || score === undefined || score === "") return null;
  const value = Number(score);
  if (!Number.isFinite(value)) return null;
  return Math.round(Math.min(Math.max(value, 0), 1) * 100);
}

export const COMPATIBILITY_TEXT = {
  label: (percent: number) => `相性 ${percent}%`,
  /** ％の意味（目安であること）。％の近くに小さく出す */
  note: "AIどうしの会話からの目安です",
} as const;
