import { cookies } from "next/headers";
import { accountDeleteRequestSchema, redactError, type OkResponse } from "@sakini/shared";
import { cancelSubscription, removeAccountData } from "@/lib/account-removal";
import { requireRequestAuth } from "@/lib/auth";
import { jsonResponse, parseJsonBody, withErrorHandling } from "@/lib/http";
import { forgetLastLogin } from "@/lib/last-login";
import { enforceRateLimit } from "@/lib/rate-limit";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";

/**
 * POST /api/account/delete：退会。プロフィール、質問票、ペルソナ、写真を削除し、ログインを無効化する。
 *   * 有料会員なら、先に定期購読を止める（退会の後に請求が続かないように）
 *   * 消し方は、年齢確認で18歳未満と分かったときと共通（lib/account-removal.ts）
 *   * 退会の理由（任意）は、退会が済んでから、利用者と結び付けずに残す（設計判断 94）
 */
export const POST = withErrorHandling(async (request: Request) => {
  const { user, supabase, via } = await requireRequestAuth(request);
  const body = await parseJsonBody(request, accountDeleteRequestSchema);
  await enforceRateLimit(supabase, "accountDelete");

  const admin = createSupabaseAdminClient();
  await cancelSubscription(admin, user.id);
  await removeAccountData(admin, user.id);

  if (via === "cookie") {
    // ブラウザのセッション Cookie を消す（サーバー側のセッションは deleteUser で無効になっている）
    await supabase.auth.signOut({ scope: "local" }).catch(() => undefined);
    // 前回のログインの方法も忘れる（アカウントはもうないため。設計判断 216。アプリは端末で消す）
    forgetLastLogin(await cookies());
  }

  await saveWithdrawalReasons(admin, body.reasons ?? [], body.comment ?? "");
  return jsonResponse<OkResponse>({ ok: true });
});

/**
 * 退会の理由を残す（利用者と結び付けない。選ばず書かなければ何も残さない）。
 * 退会は済んでいるので、残せなくても退会の結果は変えない（記録だけ）
 */
async function saveWithdrawalReasons(
  admin: ReturnType<typeof createSupabaseAdminClient>,
  reasons: readonly string[],
  comment: string,
): Promise<void> {
  if (reasons.length === 0 && !comment) return;
  const { error } = await admin
    .from("feedback")
    .insert({ source: "withdrawal", reasons: [...new Set(reasons)], body: comment || null });
  if (error) console.error("[account/delete] failed to save reasons", redactError(error));
}
