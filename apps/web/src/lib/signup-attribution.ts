import "server-only";
import {
  decodeAttributionCookie,
  redactError,
  type AttributionPlatform,
  type SignupAttribution,
  type StoredAttribution,
} from "@sakini/shared";
import type { createSupabaseAdminClient } from "@/lib/supabase/admin";

type AdminClient = ReturnType<typeof createSupabaseAdminClient>;

export type SignupAttributionInput = StoredAttribution & { platform: AttributionPlatform };

/**
 * 登録の同意で記録する、広告などの来た元（設計判断 129）。
 * Web（Cookie のログイン）は proxy が Cookie にしまったものだけを使い、送られてきた値は使わない。
 * アプリ（Bearer）は、Google Play の参照元から読んで送ってきたものを使う。どちらもなければ null
 */
export function signupAttributionOf(
  via: "cookie" | "bearer",
  cookieValue: string | undefined,
  fromApp: SignupAttribution | undefined,
  now: number,
): SignupAttributionInput | null {
  if (via === "cookie") {
    const stored = decodeAttributionCookie(cookieValue, now);
    return stored ? { ...stored, platform: "web" } : null;
  }
  if (!fromApp) return null;
  const landedAt = fromApp.landedAt ? Date.parse(fromApp.landedAt) : now;
  return {
    platform: "app",
    source: fromApp.source,
    medium: fromApp.medium ?? null,
    campaign: fromApp.campaign ?? null,
    landedAt: Number.isFinite(landedAt) ? landedAt : now,
  };
}

/**
 * はじめての同意（登録）のときだけ記録する（同意し直し・審査用アカウント・30日を過ぎたものは DB の関数が数えない）。
 * 数えるためだけのものなので、記録できなくても登録は止めない（ログに残す）
 */
export async function recordSignupAttribution(
  admin: AdminClient,
  userId: string,
  attribution: SignupAttributionInput,
): Promise<void> {
  const { error } = await admin.rpc("record_signup_attribution", {
    p_user_id: userId,
    p_platform: attribution.platform,
    p_source: attribution.source,
    p_medium: attribution.medium ?? undefined,
    p_campaign: attribution.campaign ?? undefined,
    p_landed_at: new Date(attribution.landedAt).toISOString(),
  });
  if (error) console.error("[consent] failed to record signup attribution", redactError(error));
}
