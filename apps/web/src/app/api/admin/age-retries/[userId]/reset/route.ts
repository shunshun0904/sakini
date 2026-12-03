import { AGE_RETRY_RESETTABLE_STATUSES, type OkResponse } from "@sakini/shared";
import type { NextRequest } from "next/server";
import { z } from "zod";
import { requireOperator } from "@/lib/auth";
import { HttpError, jsonResponse, withErrorHandling } from "@/lib/http";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { recordOperatorAction } from "@/lib/audit";

const userIdSchema = z.uuid();

/**
 * POST /api/admin/age-retries/{userId}/reset：年齢確認の出し直しの回数を戻す（設計判断 80・177）。
 * 却下が上限に届いて画面から出し直せなくなった人を、運営がお問い合わせで確かめたうえで、もう一度出せるようにする
 * （profiles.age_retry_reset_at を今にする。それより前の却下は数えない）。
 * 上限に届いていない人と、年齢確認を出せない状態（利用停止・退会・待機中）の人には使えない。操作の記録に残す
 */
export const POST = withErrorHandling(
  async (request: NextRequest, ctx: RouteContext<"/api/admin/age-retries/[userId]/reset">) => {
    const { user: operator } = await requireOperator(request);
    const { userId } = await ctx.params;
    if (!userIdSchema.safeParse(userId).success) throw new HttpError("not_found");

    const admin = createSupabaseAdminClient();
    const { data: profile, error: profileError } = await admin
      .from("profiles")
      .select("status")
      .eq("user_id", userId)
      .maybeSingle();
    if (profileError) throw profileError;
    if (!profile) throw new HttpError("not_found");
    if (!AGE_RETRY_RESETTABLE_STATUSES.includes(profile.status)) {
      throw new HttpError("conflict", "利用停止中・退会済み・待機中の人の回数は戻せません。");
    }

    const { data: retries, error: retryError } = await admin.rpc("age_verification_retries", {
      p_user_ids: [userId],
    });
    if (retryError) throw retryError;
    const retry = retries?.[0];
    if (!retry?.blocked) {
      throw new HttpError("conflict", "この人は、出し直しの上限に届いていません。");
    }

    const { error } = await admin
      .from("profiles")
      .update({ age_retry_reset_at: new Date().toISOString() })
      .eq("user_id", userId);
    if (error) throw error;

    await recordOperatorAction(admin, operator.id, {
      action: "reset_age_retry",
      targetType: "user",
      targetId: userId,
      targetUserId: userId,
      detail: { rejections: retry.rejections, max_rejections: retry.max_rejections },
    });
    return jsonResponse<OkResponse>({ ok: true });
  },
);
