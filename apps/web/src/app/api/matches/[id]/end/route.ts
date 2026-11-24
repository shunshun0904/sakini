import type { OkResponse } from "@sakini/shared";
import type { NextRequest } from "next/server";
import { z } from "zod";
import { requireRequestAuth } from "@/lib/auth";
import { HttpError, jsonResponse, withErrorHandling } from "@/lib/http";
import { enforceRateLimit } from "@/lib/rate-limit";

const idSchema = z.uuid();

/**
 * POST /api/matches/{id}/end：本マッチングを終える（設計判断 81）。
 * お互いにメッセージを送れなくなる（これまでのメッセージは残る）。理由は聞かず、通報ではないので運営には知らせない。
 * DB 関数 end_match が本人の権限で行う（当事者でなければ見つからない扱い。すでに終わっていれば何もしない）。
 */
export const POST = withErrorHandling(
  async (request: NextRequest, ctx: RouteContext<"/api/matches/[id]/end">) => {
    const { user, supabase } = await requireRequestAuth(request);
    const { id } = await ctx.params;
    if (!idSchema.safeParse(id).success) throw new HttpError("not_found");
    await enforceRateLimit("endMatch", user.id);

    const { error } = await supabase.rpc("end_match", { p_match_id: id });
    if (error) {
      if (error.code === "P0002") {
        throw new HttpError("not_found", "この本マッチングは見つかりません。");
      }
      throw error;
    }
    return jsonResponse<OkResponse>({ ok: true });
  },
);
