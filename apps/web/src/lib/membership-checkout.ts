import { isFreePhase, type Database } from "@sakini/shared";
import type { SupabaseClient } from "@supabase/supabase-js";
import { getServicePhase } from "@/lib/service-phase";

export type CheckoutBlock = {
  code: "conflict" | "precondition_failed" | "not_found";
  message: string;
};

/**
 * この人が有料会員を申し込めないときは、その理由を返す（申し込めるなら null）。
 * 最終確認画面と、申し込みの API（POST /api/billing/checkout）で同じ決まりを使う。
 * supabase は、本人のセッションで呼ぶ（messaging_access は auth.uid() を見る）
 */
export async function checkoutBlock(
  supabase: SupabaseClient<Database>,
  userId: string,
): Promise<CheckoutBlock | null> {
  if (isFreePhase(await getServicePhase())) {
    return {
      code: "conflict",
      message:
        "正式公開までは、すべての機能を無料でご利用いただけます。有料会員の申し込みは、正式公開の後に始まります。",
    };
  }
  const [accessResult, profileResult] = await Promise.all([
    supabase.rpc("messaging_access"),
    supabase.from("profiles").select("status").eq("user_id", userId).single(),
  ]);
  if (accessResult.error) throw accessResult.error;
  if (profileResult.error) throw profileResult.error;
  const access = accessResult.data?.[0];
  if (!access) return { code: "not_found", message: "お申し込みの情報が見つかりませんでした。" };
  if (!["active", "paused"].includes(profileResult.data.status)) {
    return { code: "precondition_failed", message: "登録の手続きが終わってから申し込めます。" };
  }
  if (access.reason === "female")
    return { code: "conflict", message: "女性は無料でメッセージできます。" };
  if (access.reason === "subscribed") return { code: "conflict", message: "すでに有料会員です。" };
  return null;
}
