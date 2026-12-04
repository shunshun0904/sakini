import {
  aiChatQuestionRequestSchema,
  type AiChatResponse,
  type AiChatSendResponse,
} from "@sakini/shared";
import type { NextRequest } from "next/server";
import { z } from "zod";
import {
  AI_CHAT_TURN_COLUMNS,
  aiChatBeginError,
  aiChatWorkerErrors,
  loadAiChat,
  toAiChatTurn,
  toAiChatUsage,
} from "@/lib/ai-chat";
import { requireRequestAuth } from "@/lib/auth";
import { HttpError, jsonResponse, parseJsonBody, withErrorHandling } from "@/lib/http";
import { enforceRateLimit } from "@/lib/rate-limit";
import { callWorker } from "@/lib/worker";

const idSchema = z.uuid();

/**
 * GET /api/proposals/{id}/ai-chat：AIとの会話（設計判断 190）。自分宛ての提案で、お相手の AI と話せるか・
 * 今日の回数・これまでの質問と返事（talk）と、お相手が自分の AI と話した会話（received。返事が済んだものだけ）。
 * 運営が止めているとき（talk.enabled が false）は、画面に話す欄を出さない
 */
export const GET = withErrorHandling(
  async (request: NextRequest, ctx: RouteContext<"/api/proposals/[id]/ai-chat">) => {
    const { user, supabase } = await requireRequestAuth(request);
    const { id } = await ctx.params;
    if (!idSchema.safeParse(id).success) throw new HttpError("not_found");
    return jsonResponse<AiChatResponse>(await loadAiChat(supabase, user.id, id));
  },
);

/**
 * POST /api/proposals/{id}/ai-chat：お相手の AI に質問し、返事を受け取る（設計判断 190）。
 * 1. DB 関数 begin_ai_chat_turn（本人のトークン）が、話せるかと1日の回数・人数を確かめて質問を残す
 * 2. ワーカーが、お相手の人物像とプロフィール、AIどうしの会話をもとに返事を作って残す（連絡先や URL のある質問は
 *    Claude に送らずに消す。運営が確かめる内容が見つかった質問は、運営に知らせ、お相手には見せない）
 * 返事を作れなかった質問は消す（1日の回数に数えない）
 */
export const POST = withErrorHandling(
  async (request: NextRequest, ctx: RouteContext<"/api/proposals/[id]/ai-chat">) => {
    const { supabase } = await requireRequestAuth(request);
    const { id } = await ctx.params;
    if (!idSchema.safeParse(id).success) throw new HttpError("not_found");
    const body = await parseJsonBody(request, aiChatQuestionRequestSchema);
    await enforceRateLimit(supabase, "aiChat");

    const { data: begun, error } = await supabase
      .rpc("begin_ai_chat_turn", { p_proposal_id: id, p_question: body.question })
      .single();
    if (error) throw aiChatBeginError(error) ?? error;

    try {
      await callWorker<{ answer: string }>(
        "/internal/ai-chats/reply",
        { turn_id: begun.turn_id },
        aiChatWorkerErrors(),
      );
    } catch (workerError) {
      // ワーカーに届かなかった・待ちきれなかったときも、質問を残さない（ワーカーが消した後なら何もしない）
      const { error: cancelError } = await supabase.rpc("cancel_my_ai_chat_turn", {
        p_turn_id: begun.turn_id,
      });
      if (cancelError) console.error("[ai-chat] cancel failed", cancelError.code);
      throw workerError;
    }

    const { data: row, error: readError } = await supabase
      .from("ai_chat_turns")
      .select(AI_CHAT_TURN_COLUMNS)
      .eq("id", begun.turn_id)
      .single();
    if (readError) throw readError;
    return jsonResponse<AiChatSendResponse>({
      turn: toAiChatTurn(row),
      usage: toAiChatUsage(begun),
    });
  },
);
