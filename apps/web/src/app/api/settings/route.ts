import { settingsUpdateRequestSchema, type SettingsResponse } from "@sakini/shared";
import { requireRequestAuth } from "@/lib/auth";
import { HttpError, jsonResponse, parseJsonBody, withErrorHandling } from "@/lib/http";
import { enforceRateLimit } from "@/lib/rate-limit";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";

/**
 * PATCH /api/settings：通知設定（メール・アプリのプッシュ通知）、お相手探しのお休み、さがすに出るか、
 * 研究・分析への協力、提案のお相手が自分の AI と話せるか、毎晩の自動のAIマッチングを受けるか
 * （設計書「画面一覧：設定」。さがすは設計判断 122、研究・分析は設計判断 147、AIとの会話は設計判断 190、
 * 毎晩の自動のAIマッチングは設計判断 197）。
 * status は運営（サーバー）だけが変えられるため、一時停止はこの API で行う。
 */
export const PATCH = withErrorHandling(async (request: Request) => {
  const { user, supabase } = await requireRequestAuth(request);
  const body = await parseJsonBody(request, settingsUpdateRequestSchema);
  await enforceRateLimit(supabase, "settings");

  // 列を名指ししない：さがすの列（discoverable。20261126110000_discover.sql）や研究・分析への協力の列
  // （research_participation。20261128130000_research_participation.sql）、AIとの会話の列（ai_chat_open。
  // 20261204170000_ai_chats.sql）、毎晩の自動のAIマッチングの列（auto_matching。
  // 20261205100100_multi_day_talks.sql）を本番の DB に足す前にこの版を出しても、通知の設定やお休みを
  // 変えられるようにする（足す前は、どれも既定のオンとして返す）
  const { data: profile, error: loadError } = await supabase
    .from("profiles")
    .select("*")
    .eq("user_id", user.id)
    .single();
  if (loadError) throw loadError;

  if (
    body.emailNotifications !== undefined ||
    body.pushNotifications !== undefined ||
    body.discoverable !== undefined ||
    body.researchParticipation !== undefined ||
    body.aiChatOpen !== undefined ||
    body.autoMatching !== undefined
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
        ...(body.researchParticipation !== undefined
          ? { research_participation: body.researchParticipation }
          : {}),
        ...(body.aiChatOpen !== undefined ? { ai_chat_open: body.aiChatOpen } : {}),
        ...(body.autoMatching !== undefined ? { auto_matching: body.autoMatching } : {}),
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
    researchParticipation:
      body.researchParticipation ?? (profile.research_participation as boolean | undefined) ?? true,
    aiChatOpen: body.aiChatOpen ?? (profile.ai_chat_open as boolean | undefined) ?? true,
    autoMatching: body.autoMatching ?? (profile.auto_matching as boolean | undefined) ?? true,
    status,
  });
});
