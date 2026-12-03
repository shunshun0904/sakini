import { isUrgentReport, reportRequestSchema, type OkResponse } from "@sakini/shared";
import { requireRequestAuth } from "@/lib/auth";
import { publicEnv } from "@/lib/env";
import { HttpError, jsonResponse, parseJsonBody, withErrorHandling } from "@/lib/http";
import { sendMailSafely } from "@/lib/mailer";
import { enforceRateLimit } from "@/lib/rate-limit";
import { serverEnv } from "@/lib/server-env";

/**
 * POST /api/reports：通報（設計書「安全対策」）。相手は提案かマッチで関わった人と、さがすの一覧に今出ている人に限る
 * （RLS。設計判断 181）。一緒にブロックするときは、通報のあとに block_user を呼ぶ（通報した人はブロックできる）。
 * 同じ相手への未対応の通報が一定数を超えると、その人は日次バッチの対象から外れる。
 * 18歳未満の疑いは1件で外れ、運営に至急のメールを送る（設計判断 75）
 */
export const POST = withErrorHandling(async (request: Request) => {
  const { user, supabase } = await requireRequestAuth(request);
  const body = await parseJsonBody(request, reportRequestSchema);
  if (body.reportedId === user.id) {
    throw new HttpError("validation_error", "自分自身は通報できません。");
  }
  await enforceRateLimit(supabase, "report");

  // 通報の参照は運営者だけなので、挿入した行は読み返さない
  const { error } = await supabase.from("reports").insert({
    reporter_id: user.id,
    reported_id: body.reportedId,
    match_id: body.matchId ?? null,
    category: body.category,
    reason: body.reason || null,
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
      ...(isUrgentReport(body.category)
        ? {
            subject: "【Sakini運営・至急】18歳未満の疑いの通報がありました",
            text: [
              "18歳未満の疑いの通報が届きました。管理画面で至急確認してください。",
              "通報された人は、運営が対応するまで日次バッチ（AIマッチング）の対象から外れています。",
              "",
              `${publicEnv.siteUrl}/admin/reports`,
            ].join("\n"),
          }
        : {
            subject: "【Sakini運営】通報がありました",
            text: [
              "通報が届きました。管理画面で内容を確認してください。",
              "",
              `${publicEnv.siteUrl}/admin/reports`,
            ].join("\n"),
          }),
    });
  }

  return jsonResponse<OkResponse>({ ok: true });
});
