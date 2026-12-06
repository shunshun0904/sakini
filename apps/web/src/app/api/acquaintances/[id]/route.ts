import type { OkResponse } from "@sakini/shared";
import type { NextRequest } from "next/server";
import { z } from "zod";
import { requireRequestAuth } from "@/lib/auth";
import { HttpError, jsonResponse, withErrorHandling } from "@/lib/http";
import { enforceRateLimit } from "@/lib/rate-limit";

const idSchema = z.uuid();

/**
 * DELETE /api/acquaintances/{id}：知り合いを避けるために登録した名前を消す（設計判断 207）。
 * 自分の登録だけを消せる（DB 関数 delete_acquaintance_key が本人の権限で行う。ほかの人の登録や、ない id は
 * 見つからない扱い）。消した名前の人とも、次の夜の日次バッチから、またお相手になりうる
 */
export const DELETE = withErrorHandling(
  async (request: NextRequest, ctx: RouteContext<"/api/acquaintances/[id]">) => {
    const { supabase } = await requireRequestAuth(request);
    const { id } = await ctx.params;
    if (!idSchema.safeParse(id).success) throw new HttpError("not_found");
    await enforceRateLimit(supabase, "settings");

    const { data: deleted, error } = await supabase.rpc("delete_acquaintance_key", { p_id: id });
    if (error) throw error;
    if (!deleted) throw new HttpError("not_found");
    return jsonResponse<OkResponse>({ ok: true });
  },
);
