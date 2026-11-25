import { adminReferralDecisionSchema, type OkResponse } from "@sakini/shared";
import type { NextRequest } from "next/server";
import { z } from "zod";
import { recordOperatorAction } from "@/lib/audit";
import { requireOperator } from "@/lib/auth";
import { HttpError, jsonResponse, parseJsonBody, withErrorHandling } from "@/lib/http";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";

const idSchema = z.uuid();

/**
 * POST /api/admin/referrals/{inviteeId}：止めた紹介（紹介した人と端末か通信元を分け合っていた）を、
 * 運営が確かめて、特典を渡すか取り消す（設計判断 100）
 */
export const POST = withErrorHandling(
  async (request: NextRequest, ctx: RouteContext<"/api/admin/referrals/[inviteeId]">) => {
    const { user: operator } = await requireOperator(request);
    const { inviteeId } = await ctx.params;
    if (!idSchema.safeParse(inviteeId).success) throw new HttpError("not_found");
    const body = await parseJsonBody(request, adminReferralDecisionSchema);

    const admin = createSupabaseAdminClient();
    if (body.decision === "release") {
      const { data, error } = await admin.rpc("admin_release_referral", { p_invitee: inviteeId });
      if (error) throw error;
      if (data === null) throw new HttpError("conflict", "この紹介は、もう止まっていません。");
    } else {
      const { data, error } = await admin.rpc("admin_cancel_referral", { p_invitee: inviteeId });
      if (error) throw error;
      if (!data) throw new HttpError("conflict", "この紹介は、もう止まっていません。");
    }

    await recordOperatorAction(admin, operator.id, {
      action: body.decision === "release" ? "release_referral" : "cancel_referral",
      targetType: "referral",
      targetId: inviteeId,
      targetUserId: inviteeId,
    });
    return jsonResponse<OkResponse>({ ok: true });
  },
);
