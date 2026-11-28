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
  "agentGenerate",
  "agentPreview",
  "questionnaire",
  "matchingCount",
  "report",
  "aiReport",
  "feedback",
  "block",
  "endMatch",
  "proposalRespond",
  "consent",
  "area",
  "settings",
  "discover",
  "pick",
  "discoverBonus",
  "location",
  "accountDelete",
  "withdrawalChoice",
  "deviceReport",
  "pushToken",
  "billingCheckout",
  "googlePlayPurchase",
  "billingPortal",
] as const;

export type UserRateLimit = (typeof USER_RATE_LIMITS)[number];

/** ログインした人の回数制限。supabase は本人のクライアント（requireRequestAuth が返すもの） */
export async function enforceRateLimit(
  supabase: SupabaseClient<Database>,
  name: UserRateLimit,
): Promise<void> {
  const { data, error } = await supabase.rpc("consume_my_rate_limit", { p_name: name });
  if (error) {
    console.error("[rate-limit] failed", error);
    throw new HttpError("internal_error");
  }
  if (data === false) throw new HttpError("rate_limited");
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
