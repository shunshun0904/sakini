import type { OkResponse } from "@sakini/shared";
import type { NextRequest } from "next/server";
import { z } from "zod";
import { requireRequestAuth } from "@/lib/auth";
import { HttpError, jsonResponse, withErrorHandling } from "@/lib/http";
import { enforceRateLimit } from "@/lib/rate-limit";

const idSchema = z.uuid();

/**
 * DELETE /api/discover/hidden/{userId}：さがすで非表示にした人を、表示に戻す（設計判断 181）。自分の記録だけを消す
 * （DB 関数 unhide_discover_user が本人の権限で行う。もう戻していても成功にする）。その日の一覧の候補に入っていれば、
 * また一覧に出る
 */
export const DELETE = withErrorHandling(
  async (request: NextRequest, ctx: RouteContext<"/api/discover/hidden/[userId]">) => {
    const { supabase } = await requireRequestAuth(request);
    const { userId } = await ctx.params;
    if (!idSchema.safeParse(userId).success) throw new HttpError("not_found");
    await enforceRateLimit(supabase, "discoverHide");

    const { error } = await supabase.rpc("unhide_discover_user", { p_target_id: userId });
    if (error) throw error;
    return jsonResponse<OkResponse>({ ok: true });
  },
);
