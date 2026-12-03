import type { OkResponse } from "@sakini/shared";
import type { NextRequest } from "next/server";
import { z } from "zod";
import { requireRequestAuth } from "@/lib/auth";
import { HttpError, jsonResponse, withErrorHandling } from "@/lib/http";
import { enforceRateLimit } from "@/lib/rate-limit";

const idSchema = z.uuid();

/**
 * DELETE /api/blocks/{userId}：ブロックを解除する（設計判断 181）。自分のブロックだけを外す（DB 関数 unblock_user が
 * 本人の権限で行う。もう解除していても成功にする）。終えた本マッチングと、期限切れにした提案は戻らない。
 * 以後、さがすや毎晩のAIマッチングで、またお相手になりうるだけ。相手には知らせない
 */
export const DELETE = withErrorHandling(
  async (request: NextRequest, ctx: RouteContext<"/api/blocks/[userId]">) => {
    const { supabase } = await requireRequestAuth(request);
    const { userId } = await ctx.params;
    if (!idSchema.safeParse(userId).success) throw new HttpError("not_found");
    await enforceRateLimit(supabase, "unblock");

    const { error } = await supabase.rpc("unblock_user", { p_blocked_id: userId });
    if (error) throw error;
    return jsonResponse<OkResponse>({ ok: true });
  },
);
