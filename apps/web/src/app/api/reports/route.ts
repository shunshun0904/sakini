import { reportRequestSchema, type OkResponse } from "@sakini/shared";
import { requireRequestAuth } from "@/lib/auth";
import { publicEnv } from "@/lib/env";
import { HttpError, jsonResponse, parseJsonBody, withErrorHandling } from "@/lib/http";
import { sendMailSafely } from "@/lib/mailer";
import { enforceRateLimit } from "@/lib/rate-limit";
import { serverEnv } from "@/lib/server-env";

/**
 * POST /api/reports：通報（設計書「安全対策」）。相手は提案かマッチで関わった人に限る（RLS）。
 * 同じ相手への未対応の通報が一定数を超えると、その人は日次バッチの対象から外れる。
 */
export const POST = withErrorHandling(async (request: Request) => {
  const { user, supabase } = await requireRequestAuth(request);
  const body = await parseJsonBody(request, reportRequestSchema);
  if (body.reportedId === user.id) {
    throw new HttpError("validation_error", "自分自身は通報できません。");
  }
  await enforceRateLimit("report", user.id);

  // 通報の参照は運営者だけなので、挿入した行は読み返さない
  const { error } = await supabase.from("reports").insert({
    reporter_id: user.id,
    reported_id: body.reportedId,
    match_id: body.matchId ?? null,
    reason: body.reason,
  });
  if (error) {
    if (error.code === "42501") throw new HttpError("forbidden", "この相手は通報できません。");
    throw error;
  }

  if (body.block) {
    const { error: blockError } = await supabase.rpc("block_user", {
      p_blocked_id: body.reportedId,
    });
    if (blockError) throw blockError;
  }

  // 運営へ知らせる。内容はメールに書かず、管理画面で確かめる
  if (serverEnv.mailOperatorTo) {
    await sendMailSafely({
      to: serverEnv.mailOperatorTo,
      subject: "【Sakini運営】通報がありました",
      text: [
        "通報が届きました。管理画面で内容を確認してください。",
        "",
        `${publicEnv.siteUrl}/admin/reports`,
      ].join("\n"),
    });
  }

  return jsonResponse<OkResponse>({ ok: true });
});
