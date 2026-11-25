import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { isFreePhase, type Database } from "@sakini/shared";
import { HttpError } from "@/lib/http";
import { getServicePhase } from "@/lib/service-phase";

/**
 * 有料会員を申し込めるかを確かめる（アプリの Google Play。設計判断 106）。本人のクライアントで読む。
 * 事前登録・β版の間・登録の手続きが終わる前・女性（無料）は申し込めない。
 * allowSubscribed が false なら、すでに有料会員の人も申し込めない（購入の確認では、同じ購入を確かめ直せるよう true）
 */
export async function assertMembershipPurchasable(
  supabase: SupabaseClient<Database>,
  userId: string,
  { allowSubscribed }: { allowSubscribed: boolean },
): Promise<void> {
  if (isFreePhase(await getServicePhase())) {
    throw new HttpError(
      "conflict",
      "正式公開までは、すべての機能を無料でご利用いただけます。有料会員の申し込みは、正式公開の後に始まります。",
    );
  }
  const [accessResult, profileResult] = await Promise.all([
    supabase.rpc("messaging_access"),
    supabase.from("profiles").select("status").eq("user_id", userId).single(),
  ]);
  if (accessResult.error) throw accessResult.error;
  if (profileResult.error) throw profileResult.error;
  const access = accessResult.data?.[0];
  if (!access) throw new HttpError("not_found");
  if (!["active", "paused"].includes(profileResult.data.status)) {
    throw new HttpError("precondition_failed", "登録の手続きが終わってから申し込めます。");
  }
  if (access.reason === "female") {
    throw new HttpError("conflict", "女性は無料でメッセージできます。");
  }
  if (!allowSubscribed && access.reason === "subscribed") {
    throw new HttpError("conflict", "すでに有料会員です。");
  }
}
