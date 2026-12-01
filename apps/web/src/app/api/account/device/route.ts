import { deviceReportSchema, type OkResponse } from "@sakini/shared";
import { recordAccountSignals } from "@/lib/account-signals";
import { requireRequestAuth } from "@/lib/auth";
import { clientIp, jsonResponse, parseJsonBody, withErrorHandling } from "@/lib/http";
import { enforceRateLimit } from "@/lib/rate-limit";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";

/**
 * POST /api/account/device：アプリが起動したときに、端末の識別子を送る（不正な複数アカウントの検出。設計判断 100）。
 * 端末と通信元を、鍵付きのハッシュにして残す（元の値は残さない）
 */
export const POST = withErrorHandling(async (request: Request) => {
  const { user, supabase } = await requireRequestAuth(request);
  const body = await parseJsonBody(request, deviceReportSchema);
  await enforceRateLimit(supabase, "deviceReport");
  await recordAccountSignals(createSupabaseAdminClient(), user.id, {
    ip: clientIp(request),
    deviceId: `${body.platform}:${body.deviceId}`,
  });
  return jsonResponse<OkResponse>({ ok: true });
});
