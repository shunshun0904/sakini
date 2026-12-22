import type { OkResponse } from "@sakini/shared";
import type { NextRequest } from "next/server";
import { z } from "zod";
import { requireRequestAuth } from "@/lib/auth";
import { HttpError, jsonResponse, withErrorHandling } from "@/lib/http";
import { enforceRateLimit } from "@/lib/rate-limit";

const idSchema = z.uuid();

/** DELETE /api/voice-requests/{id}：残した希望を消す（自分の分だけ。RLS。設計判断 251） */
export const DELETE = withErrorHandling(
  async (request: NextRequest, ctx: RouteContext<"/api/voice-requests/[id]">) => {
    const { supabase, user } = await requireRequestAuth(request);
    const { id } = await ctx.params;
    if (!idSchema.safeParse(id).success) throw new HttpError("not_found");
    await enforceRateLimit(supabase, "settings");

    const { data, error } = await supabase
      .from("voice_requests")
      .delete()
      .eq("id", id)
      .eq("user_id", user.id)
      .select("id");
    if (error) throw error;
    if (data.length === 0) throw new HttpError("not_found");
    return jsonResponse<OkResponse>({ ok: true });
  },
);
