import {
  AI_CHAT_ERROR_TEXT,
  aiChatEnjoyedRequestSchema,
  type AiChatEnjoyedResponse,
} from "@sakini/shared";
import type { NextRequest } from "next/server";
import { z } from "zod";
import { requireRequestAuth } from "@/lib/auth";
import { HttpError, jsonResponse, parseJsonBody, withErrorHandling } from "@/lib/http";
import { enforceRateLimit } from "@/lib/rate-limit";

const idSchema = z.uuid();

/**
 * PUT /api/proposals/{id}/ai-chat/enjoyed：お相手の AI との会話に「楽しかった」を付ける・外す（設計判断 190）。
 * 返事が1つ以上ある会話だけ。AI のモテを数えるのに使い、お相手には個別に見せない
 */
export const PUT = withErrorHandling(
  async (request: NextRequest, ctx: RouteContext<"/api/proposals/[id]/ai-chat/enjoyed">) => {
    const { supabase } = await requireRequestAuth(request);
    const { id } = await ctx.params;
    if (!idSchema.safeParse(id).success) throw new HttpError("not_found");
    const body = await parseJsonBody(request, aiChatEnjoyedRequestSchema);
    await enforceRateLimit(supabase, "aiChat");

    const { error } = await supabase.rpc("set_ai_chat_enjoyed", {
      p_proposal_id: id,
      p_enjoyed: body.enjoyed,
    });
    if (error) {
      if (error.code === "P0002") throw new HttpError("not_found", AI_CHAT_ERROR_TEXT.notStarted);
      throw error;
    }
    return jsonResponse<AiChatEnjoyedResponse>({ enjoyed: body.enjoyed });
  },
);
