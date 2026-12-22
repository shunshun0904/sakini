import {
  pushTokenDeleteRequestSchema,
  pushTokenRequestSchema,
  type OkResponse,
} from "@sakini/shared";
import { requireRequestAuth } from "@/lib/auth";
import { HttpError, jsonResponse, parseJsonBody, withErrorHandling } from "@/lib/http";
import { enforceRateLimit } from "@/lib/rate-limit";
import { serverEnv } from "@/lib/server-env";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";

/**
 * POST /api/account/push-token：アプリのプッシュ通知の宛先（Expo の push token）を登録する（設計判断 102）。
 * ログインした本人の分だけ登録する。同じ端末で別のアカウントにログインし直したら、宛先はその人に移る
 */
export const POST = withErrorHandling(async (request: Request) => {
  const { user, supabase } = await requireRequestAuth(request);
  const body = await parseJsonBody(request, pushTokenRequestSchema);
  // iPhone の Web の宛先は、署名の鍵を入れて使い始めてから受け付ける（設計判断 252）
  if (body.platform === "web" && !serverEnv.vapidPrivateKey) throw new HttpError("not_found");
  await enforceRateLimit(supabase, "pushToken");
  const { error } = await createSupabaseAdminClient().rpc("register_push_token", {
    p_user_id: user.id,
    p_token: body.token,
    p_platform: body.platform,
  });
  if (error) throw error;
  return jsonResponse<OkResponse>({ ok: true });
});

/** DELETE /api/account/push-token：ログアウトするときに、この端末の宛先を消す（本人の宛先だけ） */
export const DELETE = withErrorHandling(async (request: Request) => {
  const { user, supabase } = await requireRequestAuth(request);
  const body = await parseJsonBody(request, pushTokenDeleteRequestSchema);
  await enforceRateLimit(supabase, "pushToken");
  const { error } = await createSupabaseAdminClient().rpc("unregister_push_token", {
    p_user_id: user.id,
    p_token: body.token,
  });
  if (error) throw error;
  return jsonResponse<OkResponse>({ ok: true });
});
