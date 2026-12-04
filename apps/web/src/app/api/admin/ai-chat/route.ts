import { adminAiChatSettingsRequestSchema, type OkResponse } from "@sakini/shared";
import { recordOperatorAction } from "@/lib/audit";
import { requireOperator } from "@/lib/auth";
import { HttpError, jsonResponse, parseJsonBody, withErrorHandling } from "@/lib/http";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";

/**
 * PUT /api/admin/ai-chat：AIとの会話（設計判断 190。提案のお相手の AI に、返事をする前に質問できる）を
 * 使えるようにする・止める（service_settings.ai_chat_enabled）。止めると、新しい質問を受け付けず、
 * 提案の画面の話す欄と、設定の切り替えを出さない（これまでの会話は、持ち主が読める）
 */
export const PUT = withErrorHandling(async (request: Request) => {
  const { user: operator } = await requireOperator(request);
  const body = await parseJsonBody(request, adminAiChatSettingsRequestSchema);

  // 運営者であることを確かめた後に、service role で切り替える
  const admin = createSupabaseAdminClient();
  const { data, error } = await admin
    .from("service_settings")
    .update({ value: body.enabled, updated_by: operator.id })
    .eq("key", "ai_chat_enabled")
    .select("key")
    .maybeSingle();
  if (error) throw error;
  if (!data) {
    throw new HttpError(
      "conflict",
      "AIとの会話の設定がありません。DB のマイグレーションを当ててから、もう一度お試しください。",
    );
  }

  await recordOperatorAction(admin, operator.id, {
    action: "change_ai_chat",
    targetType: "service_setting",
    targetId: "ai_chat_enabled",
    detail: { enabled: body.enabled },
  });
  return jsonResponse<OkResponse>({ ok: true });
});
