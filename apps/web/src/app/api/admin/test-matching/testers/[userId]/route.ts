import type { OkResponse } from "@sakini/shared";
import type { NextRequest } from "next/server";
import { z } from "zod";
import { recordOperatorAction } from "@/lib/audit";
import { requireOperator } from "@/lib/auth";
import { HttpError, jsonResponse, withErrorHandling } from "@/lib/http";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";

const idSchema = z.uuid();

/**
 * DELETE /api/admin/test-matching/testers/{userId}：テスト用アカウントの指定を外す（設計判断 141）。
 * 外すと、事前登録の間の毎晩の AIマッチングの対象から外れる（それまでの会話や本マッチングは残る）
 */
export const DELETE = withErrorHandling(
  async (request: NextRequest, ctx: RouteContext<"/api/admin/test-matching/testers/[userId]">) => {
    const { user: operator } = await requireOperator(request);
    const { userId } = await ctx.params;
    if (!idSchema.safeParse(userId).success) throw new HttpError("not_found");

    // 運営者であることを確かめた後に、service role で外す（テスト用アカウントの印だけ）
    const admin = createSupabaseAdminClient();
    const { data, error } = await admin
      .from("review_accounts")
      .delete()
      .eq("user_id", userId)
      .eq("role", "tester")
      .select("user_id");
    if (error) throw error;
    if (!data || data.length === 0) throw new HttpError("not_found");

    await recordOperatorAction(admin, operator.id, {
      action: "change_test_account",
      targetType: "review_account",
      targetId: userId,
      targetUserId: userId,
      detail: { change: "remove" },
    });
    return jsonResponse<OkResponse>({ ok: true });
  },
);
