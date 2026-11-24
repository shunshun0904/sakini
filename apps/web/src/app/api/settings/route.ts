import { settingsUpdateRequestSchema, type SettingsResponse } from "@sakini/shared";
import { requireRequestAuth } from "@/lib/auth";
import { HttpError, jsonResponse, parseJsonBody, withErrorHandling } from "@/lib/http";
import { enforceRateLimit } from "@/lib/rate-limit";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";

/**
 * PATCH /api/settings：通知設定とお相手探しのお休み（設計書「画面一覧：設定」）。
 * status は運営（サーバー）だけが変えられるため、一時停止はこの API で行う。
 */
export const PATCH = withErrorHandling(async (request: Request) => {
  const { user, supabase } = await requireRequestAuth(request);
  const body = await parseJsonBody(request, settingsUpdateRequestSchema);
  await enforceRateLimit("settings", user.id);

  const { data: profile, error: loadError } = await supabase
    .from("profiles")
    .select("status, email_notifications")
    .eq("user_id", user.id)
    .single();
  if (loadError) throw loadError;

  if (body.emailNotifications !== undefined) {
    const { error } = await supabase
      .from("profiles")
      .update({ email_notifications: body.emailNotifications })
      .eq("user_id", user.id);
    if (error) throw error;
  }

  let status = profile.status;
  if (body.agentPaused !== undefined) {
    if (profile.status !== "active" && profile.status !== "paused") {
      throw new HttpError(
        "precondition_failed",
        "お相手探しのお休みは、登録が終わってから使えます。",
      );
    }
    status = body.agentPaused ? "paused" : "active";
    const admin = createSupabaseAdminClient();
    const { error } = await admin
      .from("profiles")
      .update({ status })
      .eq("user_id", user.id)
      .in("status", ["active", "paused"]);
    if (error) throw error;
  }

  return jsonResponse<SettingsResponse>({
    emailNotifications: body.emailNotifications ?? profile.email_notifications,
    status,
  });
});
