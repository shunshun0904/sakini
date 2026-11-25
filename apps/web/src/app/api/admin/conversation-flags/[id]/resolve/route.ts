import { adminConversationFlagResolveRequestSchema, type OkResponse } from "@sakini/shared";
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
 * POST /api/admin/conversation-flags/{id}/resolve：会話の不適切な内容（判定の AI が、相手の AI の発言から
 * 見つけたもの。設計判断 101）の対応。対応済み（必要なら、発言した AI の本人を利用停止）か、問題なしとして閉じる
 */
export const POST = withErrorHandling(
  async (request: NextRequest, ctx: RouteContext<"/api/admin/conversation-flags/[id]/resolve">) => {
    const { user: operator } = await requireOperator(request);
    const { id } = await ctx.params;
    if (!idSchema.safeParse(id).success) throw new HttpError("not_found");
    const body = await parseJsonBody(request, adminConversationFlagResolveRequestSchema);

    const admin = createSupabaseAdminClient();
    const { data: flag, error: loadError } = await admin
      .from("conversation_flags")
      .select("id, flagged_user_id, status")
      .eq("id", id)
      .maybeSingle();
    if (loadError) throw loadError;
    if (!flag) throw new HttpError("not_found");
    if (flag.status !== "open") throw new HttpError("conflict", ALREADY_RESOLVED);

    // 利用停止を先に行う（失敗しても未対応のまま残り、やり直せる）
    if (body.suspendUser) await suspendUserAndNotify(admin, flag.flagged_user_id);

    const { data, error } = await admin
      .from("conversation_flags")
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
              detail: { conversationFlagId: flag.id },
            },
          ]
        : []),
      {
        action: "resolve_conversation_flag",
        targetType: "conversation_flag",
        targetId: flag.id,
        targetUserId: flag.flagged_user_id,
        detail: { decision: body.decision, suspended: Boolean(body.suspendUser) },
      },
    ]);
    return jsonResponse<OkResponse>({ ok: true });
  },
);
