import {
  REFERRAL_FREE_MONTH_DAYS,
  REFERRAL_MONTHLY_LIMIT,
  type ReferralSummary,
} from "@sakini/shared";

/** 申し込みの画面（Stripe Checkout）の有効期限。Stripe の既定は作ってから24時間 */
export const CHECKOUT_RESERVATION_MS = 24 * 60 * 60 * 1000;
/** Stripe の無料期間の上限（日） */
const MAX_TRIAL_DAYS = 730;

/** 申し込みのために予約した特典が、まだ有効か（申し込みの画面の期限が切れていないか） */
export function isReservationActive(reservedAt: string | null, now: Date): boolean {
  if (!reservedAt) return false;
  return now.getTime() - new Date(reservedAt).getTime() < CHECKOUT_RESERVATION_MS;
}

/** 1か月無料の特典の数から、申し込み時の無料期間（日）を決める */
export function trialDaysFor(freeMonths: number): number {
  return Math.min(MAX_TRIAL_DAYS, Math.max(0, freeMonths) * REFERRAL_FREE_MONTH_DAYS);
}

/** 日本時間の今月の初め */
export function startOfMonthInJapan(now: Date): Date {
  const jst = new Date(now.getTime() + 9 * 60 * 60 * 1000);
  return new Date(Date.UTC(jst.getUTCFullYear(), jst.getUTCMonth(), 1) - 9 * 60 * 60 * 1000);
}

type ReferralRow = { inviter_id: string; status: string };
type RewardRow = {
  role: string;
  kind: string;
  status: string;
  ai_bonus_until: string | null;
  created_at: string;
};

/** 紹介と特典の行から、マイページや API で見せる状況をまとめる */
export function summarizeReferrals({
  userId,
  code,
  url,
  referrals,
  rewards,
  now,
}: {
  userId: string;
  code: string;
  url: string;
  referrals: readonly ReferralRow[];
  rewards: readonly RewardRow[];
  now: Date;
}): ReferralSummary {
  const mine = referrals.filter((r) => r.inviter_id === userId);
  const monthStart = startOfMonthInJapan(now).getTime();
  const bonusUntil = rewards
    .filter((r) => r.kind === "ai_bonus" && r.status === "applied" && r.ai_bonus_until)
    .map((r) => r.ai_bonus_until as string)
    .filter((until) => new Date(until).getTime() > now.getTime())
    .sort()
    .at(-1);
  return {
    code,
    url,
    invited: {
      qualified: mine.filter((r) => r.status === "qualified").length,
      pending: mine.filter((r) => r.status === "pending").length,
    },
    rewardedThisMonth: rewards.filter(
      (r) => r.role === "inviter" && new Date(r.created_at).getTime() >= monthStart,
    ).length,
    monthlyLimit: REFERRAL_MONTHLY_LIMIT,
    freeMonths: {
      pending: rewards.filter((r) => r.kind === "free_month" && r.status === "pending").length,
      applied: rewards.filter((r) => r.kind === "free_month" && r.status === "applied").length,
    },
    aiBonusUntil: bonusUntil ?? null,
  };
}
