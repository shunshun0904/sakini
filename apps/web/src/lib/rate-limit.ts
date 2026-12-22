import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@sakini/shared";
import { HttpError } from "@/lib/http";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";

/**
 * 回数制限（設計書「非機能要件：不正利用の防止」）。DB で数えるため、サーバーが複数台でも共有される。
 *
 * ログインした人の分は、本人のトークン（RLS が効くクライアント）で consume_my_rate_limit を呼ぶ（設計判断 152）。
 * 数える名前は DB が auth.uid() から作り、上限と窓は DB の決まり（private.rate_limit_rules。説明もそこにある）から
 * 読むので、ここでは名前だけを渡す。上限を変えたり名前を足したりするときは、マイグレーションで決まりを変える
 * （ここの一覧と決まりがそろっているかは security-checks.test.ts が確かめる）
 */
export const USER_RATE_LIMITS = [
  "ageVerification",
  "agentCreate",
  "agentGenerate",
  "agentPreview",
  "questionnaire",
  "matchingCount",
  "report",
  "aiReport",
  "feedback",
  "block",
  "unblock",
  "endMatch",
  "proposalRespond",
  "consent",
  "area",
  "settings",
  "discover",
  "pick",
  "discoverBonus",
  "discoverHide",
  "location",
  "accountDelete",
  "withdrawalChoice",
  "deviceReport",
  "pushToken",
  "messagePush",
  "billingCheckout",
  "googlePlayPurchase",
  "billingPortal",
  "billingEmail",
  "aiChat",
  "acquaintance",
  "voiceRequest",
] as const;

export type UserRateLimit = (typeof USER_RATE_LIMITS)[number];

/**
 * ログインした人の回数を1つ数え、上限の中なら true を返す（上限に当たったら false。DB が上限に当たった人を数える）。
 * supabase は本人のクライアント（requireRequestAuth が返すもの）
 */
export async function consumeRateLimit(
  supabase: SupabaseClient<Database>,
  name: UserRateLimit,
): Promise<boolean> {
  const { data, error } = await supabase.rpc("consume_my_rate_limit", { p_name: name });
  if (error) {
    console.error("[rate-limit] failed", error);
    throw new HttpError("internal_error");
  }
  return data !== false;
}

/** ログインした人の回数制限。上限に当たったら 429（message を渡すと、その文言を利用者に出す） */
export async function enforceRateLimit(
  supabase: SupabaseClient<Database>,
  name: UserRateLimit,
  message?: string,
): Promise<void> {
  if (!(await consumeRateLimit(supabase, name))) throw new HttpError("rate_limited", message);
}

/** 失敗した分を数えない回数制限（DB の refund_rate_limit が戻せる名前と同じ。設計判断 166） */
export const REFUNDABLE_RATE_LIMITS = ["agentPreview"] as const satisfies readonly UserRateLimit[];

/**
 * 失敗した分の回数を1つ戻す（サンプル会話が作れなかったとき。設計判断 166）。回数は呼ぶ前に数える
 * （同時に押しても上限を超えない）ので、失敗したら戻す。本人が自分で戻せると上限の意味がなくなるので、
 * 本人のトークンでは呼べない関数を、サーバーの secret キーで呼ぶ。userId は requireRequestAuth で確かめた本人。
 * 戻せなくても利用者には元のエラーを返したいので、ここでは投げずに記録だけ残す
 */
export async function refundRateLimit(
  name: (typeof REFUNDABLE_RATE_LIMITS)[number],
  userId: string,
): Promise<void> {
  const admin = createSupabaseAdminClient();
  const { error } = await admin.rpc("refund_rate_limit", { p_name: name, p_user: userId });
  if (error) console.error("[rate-limit] refund failed", name, error);
}

/**
 * ログインしていない人の回数制限（IP で数える）。本人のトークンがないので、サーバーの secret キーで数える。
 * 上限はここで決める（本人の分と違い、利用者が直接呼べる関数ではないため）
 */
export const IP_RATE_LIMITS = {
  contact: { limit: 5, windowSeconds: 60 * 60 },
} as const;

export async function enforceIpRateLimit(
  name: keyof typeof IP_RATE_LIMITS,
  ip: string,
): Promise<void> {
  const { limit, windowSeconds } = IP_RATE_LIMITS[name];
  const admin = createSupabaseAdminClient();
  const { data, error } = await admin.rpc("consume_rate_limit", {
    p_key: `${name}:${ip}`,
    p_limit: limit,
    p_window_seconds: windowSeconds,
  });
  if (error) {
    console.error("[rate-limit] failed", error);
    throw new HttpError("internal_error");
  }
  if (data === false) throw new HttpError("rate_limited");
}
