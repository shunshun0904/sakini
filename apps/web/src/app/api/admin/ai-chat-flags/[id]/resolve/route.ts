import { adminAiChatFlagResolveRequestSchema, type OkResponse } from "@sakini/shared";
import type { NextRequest } from "next/server";
import { z } from "zod";
import { recordOperatorActions } from "@/lib/audit";
import { requireOperator } from "@/lib/auth";
import { HttpError, jsonResponse, parseJsonBody, withErrorHandling } from "@/lib/http";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { suspendUserAndNotify } from "@/lib/suspension";

const idSchema = z.uuid();
const ALREADY_RESOLVED = "この内容はすでに対応済みです。";

/**
 * POST /api/admin/ai-chat-flags/{id}/resolve：AIとの会話（設計判断 190）で、話す人の質問に見つかった内容の対応。
 * 対応済み（必要なら、質問した本人を利用停止）か、問題なしとして閉じる（会話の不適切な内容と同じ）
 */
export const POST = withErrorHandling(
  async (request: NextRequest, ctx: RouteContext<"/api/admin/ai-chat-flags/[id]/resolve">) => {
    const { user: operator } = await requireOperator(request);
    const { id } = await ctx.params;
    if (!idSchema.safeParse(id).success) throw new HttpError("not_found");
    const body = await parseJsonBody(request, adminAiChatFlagResolveRequestSchema);

    const admin = createSupabaseAdminClient();
    const { data: flag, error: loadError } = await admin
      .from("ai_chat_flags")
      .select("id, flagged_user_id, status")
      .eq("id", id)
      .maybeSingle();
    if (loadError) throw loadError;
    if (!flag) throw new HttpError("not_found");
    if (flag.status !== "open") throw new HttpError("conflict", ALREADY_RESOLVED);

    // 利用停止を先に行う（失敗しても未対応のまま残り、やり直せる）
    if (body.suspendUser) await suspendUserAndNotify(admin, flag.flagged_user_id);

    const { data, error } = await admin
      .from("ai_chat_flags")
      .update({
        status: body.decision,
        resolved_by: operator.id,
        resolved_at: new Date().toISOString(),
      })
      .eq("id", id)
      .eq("status", "open")
      .select("id");
    if (error) throw error;
    if (!data || data.length === 0) throw new HttpError("conflict", ALREADY_RESOLVED);

    await recordOperatorActions(admin, operator.id, [
      ...(body.suspendUser
        ? [
            {
              action: "suspend_user" as const,
              targetType: "user",
              targetId: flag.flagged_user_id,
              targetUserId: flag.flagged_user_id,
              detail: { aiChatFlagId: flag.id },
            },
          ]
        : []),
      {
        action: "resolve_ai_chat_flag",
        targetType: "ai_chat_flag",
        targetId: flag.id,
        targetUserId: flag.flagged_user_id,
        detail: { decision: body.decision, suspended: Boolean(body.suspendUser) },
      },
    ]);
    return jsonResponse<OkResponse>({ ok: true });
  },
);
