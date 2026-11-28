import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  MEMBERSHIP_MONTHLY_YEN,
  referralPath,
  type Database,
  type ReferralSummary,
} from "@sakini/shared";
import { getStripe } from "@/lib/billing";
import { publicEnv } from "@/lib/env";
import { isReservationActive, summarizeReferrals, trialDaysFor } from "@/lib/referral-rules";
import { ENTITLED_STATUSES } from "@/lib/subscription-row";

/**
 * 友だち紹介の「1か月無料」を Stripe に適用する（サーバーだけで使う。書き込む関数には service role のクライアントを渡す。
 * 本人の特典を読むだけの freeMonthsForCheckout は、本人のクライアントで読める（RLS。設計判断 152））。
 *   有料会員中：Stripe の残高に1か月分の値引きを入れる（次の請求から差し引かれる）
 *   有料会員でない：申し込みの画面（Checkout）の無料期間にする。画面を作ったら予約し、完了したら使ったことにする
 */
type Admin = SupabaseClient<Database>;

type PendingReward = { id: string; reserved_at: string | null };

async function pendingFreeMonths(client: Admin, userId: string, now: Date) {
  const { data, error } = await client
    .from("referral_rewards")
    .select("id, reserved_at")
    .eq("user_id", userId)
    .eq("kind", "free_month")
    .eq("status", "pending");
  if (error) throw error;
  // 申し込みの画面で使う予定の特典（期限内の予約）は除く
  return ((data ?? []) as PendingReward[]).filter((r) => !isReservationActive(r.reserved_at, now));
}

/** 申し込みで使う特典と、無料期間（日） */
export async function freeMonthsForCheckout(
  client: Admin,
  userId: string,
  now: Date = new Date(),
): Promise<{ ids: string[]; trialDays: number }> {
  const rewards = await pendingFreeMonths(client, userId, now);
  return { ids: rewards.map((r) => r.id), trialDays: trialDaysFor(rewards.length) };
}

/** 申し込みの画面を作ったら、使う特典を予約する（24時間で期限切れ） */
export async function reserveFreeMonths(
  admin: Admin,
  ids: readonly string[],
  checkoutSessionId: string,
): Promise<void> {
  if (ids.length === 0) return;
  const { error } = await admin
    .from("referral_rewards")
    .update({ checkout_session_id: checkoutSessionId, reserved_at: new Date().toISOString() })
    .in("id", [...ids])
    .eq("status", "pending");
  if (error) throw error;
}

/** 申し込みが完了したら、その画面で予約していた特典を使ったことにする */
export async function markCheckoutFreeMonthsApplied(
  admin: Admin,
  checkoutSessionId: string,
  subscriptionId: string,
): Promise<void> {
  const { error } = await admin
    .from("referral_rewards")
    .update({
      status: "applied",
      applied_at: new Date().toISOString(),
      stripe_reference: subscriptionId,
    })
    .eq("checkout_session_id", checkoutSessionId)
    .eq("status", "pending");
  if (error) throw error;
}

/**
 * 有料会員中の人の、まだ使っていない1か月無料を、Stripe の残高（次の請求からの値引き）にする。
 * 同じ特典で二重に値引きしないよう、Stripe には特典ごとの冪等キーを付ける。失敗したものは次の機会に適用する。
 */
export async function applyFreeMonthsAsCredit(
  admin: Admin,
  userIds: readonly string[],
  now: Date = new Date(),
): Promise<number> {
  const stripe = getStripe();
  if (!stripe) return 0;
  let applied = 0;
  for (const userId of new Set(userIds)) {
    try {
      const { data: subscription, error } = await admin
        .from("subscriptions")
        .select("provider, status, customer_id")
        .eq("user_id", userId)
        .maybeSingle();
      if (error) throw error;
      // Google Play の有料会員には、ワーカーが次の請求日を遅らせて渡す（設計判断 106）
      if (subscription?.provider !== "stripe") continue;
      if (!subscription.customer_id || !ENTITLED_STATUSES.has(subscription.status)) continue;

      for (const reward of await pendingFreeMonths(admin, userId, now)) {
        const transaction = await stripe.customers.createBalanceTransaction(
          subscription.customer_id,
          {
            amount: -MEMBERSHIP_MONTHLY_YEN,
            currency: "jpy",
            description: "友だち紹介の特典（有料会員1か月分の値引き）",
            metadata: { referral_reward_id: reward.id, user_id: userId },
          },
          { idempotencyKey: `referral-reward-${reward.id}` },
        );
        const { error: updateError } = await admin
          .from("referral_rewards")
          .update({
            status: "applied",
            applied_at: new Date().toISOString(),
            stripe_reference: transaction.id,
          })
          .eq("id", reward.id)
          .eq("status", "pending");
        if (updateError) throw updateError;
        applied += 1;
      }
    } catch (error) {
      console.error("[referral] failed to apply the free month as credit", userId, error);
    }
  }
  return applied;
}

/** 招待された人の紹介にかかわる2人（招待された人と、紹介した人） */
export async function referralParties(admin: Admin, inviteeId: string): Promise<string[]> {
  const { data } = await admin
    .from("referrals")
    .select("inviter_id")
    .eq("invitee_id", inviteeId)
    .maybeSingle();
  return data ? [inviteeId, data.inviter_id] : [inviteeId];
}

/** 本人の招待コード（なければ作る）と紹介の状況。本人のクライアントで読む（RLS） */
export async function loadReferralSummary(
  supabase: SupabaseClient<Database>,
  userId: string,
  now: Date = new Date(),
): Promise<ReferralSummary> {
  const [codeResult, referralsResult, rewardsResult] = await Promise.all([
    supabase.rpc("my_referral_code"),
    supabase.from("referrals").select("inviter_id, status"),
    supabase
      .from("referral_rewards")
      .select("role, kind, status, ai_bonus_until, created_at")
      .eq("user_id", userId),
  ]);
  if (codeResult.error) throw codeResult.error;
  if (referralsResult.error) throw referralsResult.error;
  if (rewardsResult.error) throw rewardsResult.error;
  const code = codeResult.data;
  return summarizeReferrals({
    userId,
    code,
    url: `${publicEnv.siteUrl}${referralPath(code)}`,
    referrals: referralsResult.data ?? [],
    rewards: rewardsResult.data ?? [],
    now,
  });
}
