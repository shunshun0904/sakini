import { feedbackRequestSchema, type OkResponse } from "@sakini/shared";
import { requireRequestAuth } from "@/lib/auth";
import { HttpError, jsonResponse, parseJsonBody, withErrorHandling } from "@/lib/http";
import { enforceRateLimit } from "@/lib/rate-limit";

/**
 * POST /api/feedback：ホームから送るご意見と、本マッチングのあとの一言（β版の声。設計判断 94）。
 * 本人の名前で、RLS 付きのクライアントで書く（本マッチングへの一言は、自分が当事者のものだけ。1回だけ）。
 * 運営は管理画面の「利用者の声」で読む
 */
export const POST = withErrorHandling(async (request: Request) => {
  const { user, supabase } = await requireRequestAuth(request);
  const body = await parseJsonBody(request, feedbackRequestSchema);
  await enforceRateLimit(supabase, "feedback");

  const { error } =
    body.source === "home"
      ? await supabase
          .from("feedback")
          .insert({ user_id: user.id, source: "home", category: body.category, body: body.body })
      : await supabase.from("feedback").insert({
          user_id: user.id,
          source: "after_match",
          match_id: body.matchId,
          rating: body.rating,
          body: body.body || null,
        });
  if (error) {
    if (error.code === "23505") {
      throw new HttpError("conflict", "この本マッチングには、もう答えています。");
    }
    // 当事者でない本マッチング（RLS で書けない）
    if (error.code === "42501") throw new HttpError("not_found", "本マッチングが見つかりません。");
    throw error;
  }
  return jsonResponse<OkResponse>({ ok: true });
});
