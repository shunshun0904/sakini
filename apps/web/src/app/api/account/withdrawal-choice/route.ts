import { withdrawalChoiceRequestSchema, type OkResponse } from "@sakini/shared";
import { requireRequestAuth } from "@/lib/auth";
import { jsonResponse, parseJsonBody, withErrorHandling } from "@/lib/http";
import { enforceRateLimit } from "@/lib/rate-limit";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";

/**
 * POST /api/account/withdrawal-choice：退会の手前の画面で選ばれたもの（お休み・有料会員だけやめる・退会する）を
 * 数える（設計判断 125）。退会の理由と同じく、利用者と結び付けずに残す。ログインは確かめるが、誰が選んだかは書かない。
 * 利用者は表を直接書けない（数をふくらませないよう、回数制限をかけてサーバーだけが書く）
 */
export const POST = withErrorHandling(async (request: Request) => {
  const { supabase } = await requireRequestAuth(request);
  const body = await parseJsonBody(request, withdrawalChoiceRequestSchema);
  await enforceRateLimit(supabase, "withdrawalChoice");

  const admin = createSupabaseAdminClient();
  const { error } = await admin.from("withdrawal_choices").insert({ choice: body.choice });
  if (error) throw error;
  return jsonResponse<OkResponse>({ ok: true });
});
