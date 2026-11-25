import { adminMessageCautionReviewRequestSchema, type OkResponse } from "@sakini/shared";
import type { NextRequest } from "next/server";
import { z } from "zod";
import { requireOperator } from "@/lib/auth";
import { HttpError, jsonResponse, parseJsonBody, withErrorHandling } from "@/lib/http";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { recordOperatorAction } from "@/lib/audit";

const idSchema = z.uuid();

/**
 * POST /api/admin/message-cautions/{id}/review：注意が出たメッセージを確かめる（設計判断 79）。
 *   ok：問題なし（運営への通知と一覧の「未確認」から外す）
 *   hidden：非表示にする（設計判断 65 と同じ。元の本文は運営だけが見られ、記録が moderation_actions に残る）
 * メッセージを読むのは、同意画面のメッセージの確認への同意（設計判断 77）の範囲
 */
export const POST = withErrorHandling(
  async (request: NextRequest, ctx: RouteContext<"/api/admin/message-cautions/[id]/review">) => {
    const { user: operator } = await requireOperator(request);
    const { id } = await ctx.params;
    if (!idSchema.safeParse(id).success) throw new HttpError("not_found");
    const body = await parseJsonBody(request, adminMessageCautionReviewRequestSchema);

    const admin = createSupabaseAdminClient();
    const { data: message, error: loadError } = await admin
      .from("messages")
      .select("id, caution, hidden_at")
      .eq("id", id)
      .maybeSingle();
    if (loadError) throw loadError;
    if (!message || message.caution === null) throw new HttpError("not_found");

    if (body.decision === "hidden" && message.hidden_at === null) {
      const { error } = await admin.rpc("moderation_hide_message", {
        p_message_id: id,
        p_operator: operator.id,
        p_reason: "詐欺・勧誘のおそれ（メッセージの注意）",
      });
      if (error) throw error;
    }

    const { error } = await admin.from("message_caution_reviews").upsert({
      message_id: id,
      decision: body.decision,
      reviewed_by: operator.id,
      reviewed_at: new Date().toISOString(),
    });
    if (error) throw error;
    await recordOperatorAction(admin, operator.id, {
      action: "review_message_caution",
      targetType: "message",
      targetId: id,
      detail: { decision: body.decision },
    });
    return jsonResponse<OkResponse>({ ok: true });
  },
);
