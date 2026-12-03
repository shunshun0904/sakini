import type { OkResponse } from "@sakini/shared";
import { requireRequestAuth } from "@/lib/auth";
import { syncBillingEmail } from "@/lib/billing";
import { jsonResponse, withErrorHandling } from "@/lib/http";
import { enforceRateLimit } from "@/lib/rate-limit";

/**
 * POST /api/billing/email：決済サービスの顧客のメールアドレス（領収書などの送り先）を、本人の今のメールアドレスに
 * そろえる（設計判断 82）。メールアドレスの変更の確認を、ブラウザで済ませたあとに呼ぶ（/auth/confirm。設計判断 183）。
 * メールアドレスは受け取らず、Supabase の Auth から読んだ本人のもの（requireRequestAuth の getUser）を使う。
 * 有料会員の記録がない人と、決済が準備中のときは何もしない
 */
export const POST = withErrorHandling(async (request: Request) => {
  const { user, supabase } = await requireRequestAuth(request);
  await enforceRateLimit(supabase, "billingEmail");
  if (user.email) await syncBillingEmail(supabase, user.id, user.email);
  return jsonResponse<OkResponse>({ ok: true });
});
