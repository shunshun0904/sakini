import { settingsUpdateRequestSchema, type SettingsResponse } from "@sakini/shared";
import { requireRequestAuth } from "@/lib/auth";
import { HttpError, jsonResponse, parseJsonBody, withErrorHandling } from "@/lib/http";
import { enforceRateLimit } from "@/lib/rate-limit";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";

/**
 * PATCH /api/settings：通知設定（メール・アプリのプッシュ通知）、お相手探しのお休み、さがすに出るか
 * （設計書「画面一覧：設定」。さがすは設計判断 122）。
 * status は運営（サーバー）だけが変えられるため、一時停止はこの API で行う。
 */
export const PATCH = withErrorHandling(async (request: Request) => {
  const { user, supabase } = await requireRequestAuth(request);
  const body = await parseJsonBody(request, settingsUpdateRequestSchema);
  await enforceRateLimit("settings", user.id);

  // 列を名指ししない：さがすの列（discoverable。20261126110000_discover.sql）を本番の DB に足す前に
  // この版を出しても、通知の設定やお休みを変えられるようにする（足す前は、さがすに出る＝既定のオンとして返す）
  const { data: profile, error: loadError } = await supabase
    .from("profiles")
    .select("*")
    .eq("user_id", user.id)
    .single();
  if (loadError) throw loadError;

  if (
    body.emailNotifications !== undefined ||
    body.pushNotifications !== undefined ||
    body.discoverable !== undefined
  ) {
    const { error } = await supabase
      .from("profiles")
      .update({
        ...(body.emailNotifications !== undefined
          ? { email_notifications: body.emailNotifications }
          : {}),
        ...(body.pushNotifications !== undefined
          ? { push_notifications: body.pushNotifications }
          : {}),
        ...(body.discoverable !== undefined ? { discoverable: body.discoverable } : {}),
      })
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
    pushNotifications: body.pushNotifications ?? profile.push_notifications,
    discoverable: body.discoverable ?? (profile.discoverable as boolean | undefined) ?? true,
    status,
  });
});
