import * as Sentry from "@sentry/nextjs";
import {
  ACQUAINTANCE_MAX,
  ACQUAINTANCE_TEXT,
  acquaintanceRequestSchema,
  type AcquaintanceCreateResponse,
  type AcquaintanceListResponse,
} from "@sakini/shared";
import { requireRequestAuth } from "@/lib/auth";
import { acquaintanceKey, acquaintanceKeySecret, loadAcquaintances } from "@/lib/acquaintances";
import { HttpError, jsonResponse, parseJsonBody, withErrorHandling } from "@/lib/http";
import { enforceRateLimit } from "@/lib/rate-limit";

/**
 * /api/acquaintances：知り合いを避ける（設計判断 207）。全員無料。
 *   GET  自分が登録した名前の一覧（種類と登録した日だけ。名前は残していないので返せない）と、登録できる数
 *   POST 会社・団体か学校の名前を登録する。名前は表記の揺れをならして鍵付きの符号にし、符号だけを DB に残す
 *        （lib/acquaintances.ts）。同じ符号を登録した人とは、次の夜の日次バッチから、毎晩のAIマッチング・さがす・
 *        選ぶでお相手にならない（DB 関数 list_excluded_pairs）。同じ名前を登録した人がいるかどうかや人数は、
 *        どこにも返さない（ほかの人の勤務先や学校を確かめる手段にしないため。回数制限も同じ理由）
 * 消すのは DELETE /api/acquaintances/{id}
 */
export const GET = withErrorHandling(async (request: Request) => {
  const { supabase } = await requireRequestAuth(request);
  return jsonResponse<AcquaintanceListResponse>({
    items: await loadAcquaintances(supabase),
    max: ACQUAINTANCE_MAX,
  });
});

export const POST = withErrorHandling(async (request: Request) => {
  const { supabase } = await requireRequestAuth(request);
  const body = await parseJsonBody(request, acquaintanceRequestSchema);

  const secret = acquaintanceKeySecret();
  if (!secret) {
    // 本番で鍵が設定されていない（設定の誤り）。運営が気づけるよう Sentry に送る
    Sentry.captureMessage("ACCOUNT_SIGNAL_SECRET is not set: acquaintance keys are not accepted");
    throw new HttpError("internal_error", ACQUAINTANCE_TEXT.errors.unavailable);
  }
  const key = acquaintanceKey(body.name, secret);
  if (!key) throw new HttpError("validation_error", ACQUAINTANCE_TEXT.errors.tooShort);

  await enforceRateLimit(supabase, "acquaintance");
  const { data: id, error } = await supabase.rpc("add_acquaintance_key", {
    p_kind: body.kind,
    p_key: key,
  });
  if (error) {
    if (error.code === "23505") throw new HttpError("conflict", ACQUAINTANCE_TEXT.errors.duplicate);
    if (error.code === "54000") throw new HttpError("conflict", ACQUAINTANCE_TEXT.errors.limit);
    if (error.code === "P0002") throw new HttpError("forbidden");
    throw error;
  }

  const item = (await loadAcquaintances(supabase)).find((row) => row.id === id);
  if (!item) throw new HttpError("internal_error");
  return jsonResponse<AcquaintanceCreateResponse>({ item }, 201);
});
