import { adminReportResolveRequestSchema, type OkResponse } from "@sakini/shared";
import type { NextRequest } from "next/server";
import { z } from "zod";
import { requireOperator } from "@/lib/auth";
import { HttpError, jsonResponse, parseJsonBody, withErrorHandling } from "@/lib/http";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { recordOperatorActions } from "@/lib/audit";
import { suspendUserAndNotify } from "@/lib/suspension";

const idSchema = z.uuid();

/**
 * POST /api/admin/reports/{id}/resolve：通報の対応。対応済み（必要なら利用停止）か、問題なしとして閉じる。
 * 利用停止にすると、その人のマッチを終了し、提案を期限切れにし、未実行の会話を取り消す。
 */
export const POST = withErrorHandling(
  async (request: NextRequest, ctx: RouteContext<"/api/admin/reports/[id]/resolve">) => {
    const { user: operator } = await requireOperator(request);
    const { id } = await ctx.params;
    if (!idSchema.safeParse(id).success) throw new HttpError("not_found");
    const body = await parseJsonBody(request, adminReportResolveRequestSchema);

    const admin = createSupabaseAdminClient();
    const { data: report, error: loadError } = await admin
      .from("reports")
      .select("id, reported_id, status")
      .eq("id", id)
      .maybeSingle();
    if (loadError) throw loadError;
    if (!report) throw new HttpError("not_found");
    if (report.status !== "open") {
      throw new HttpError("conflict", "この通報はすでに対応済みです。");
    }

    // 利用停止を先に行う（失敗しても通報は未対応のまま残り、やり直せる）
    if (body.suspendUser) await suspendUserAndNotify(admin, report.reported_id);

    const { data, error } = await admin
      .from("reports")
      .update({
        status: body.decision,
        resolved_by: operator.id,
        resolved_at: new Date().toISOString(),
      })
      .eq("id", id)
      .eq("status", "open")
      .select("id");
    if (error) throw error;
    if (!data || data.length === 0) {
      throw new HttpError("conflict", "この通報はすでに対応済みです。");
    }
    await recordOperatorActions(admin, operator.id, [
      ...(body.suspendUser
        ? [
            {
              action: "suspend_user" as const,
              targetType: "user",
              targetId: report.reported_id,
              targetUserId: report.reported_id,
              detail: { reportId: report.id },
            },
          ]
        : []),
      {
        action: "resolve_report",
        targetType: "report",
        targetId: report.id,
        targetUserId: report.reported_id,
        detail: { decision: body.decision, suspended: Boolean(body.suspendUser) },
      },
    ]);
    return jsonResponse<OkResponse>({ ok: true });
  },
);
