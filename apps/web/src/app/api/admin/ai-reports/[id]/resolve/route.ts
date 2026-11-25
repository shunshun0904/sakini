import { adminAiReportResolveRequestSchema, type OkResponse } from "@sakini/shared";
import type { NextRequest } from "next/server";
import { z } from "zod";
import { requireOperator } from "@/lib/auth";
import { HttpError, jsonResponse, parseJsonBody, withErrorHandling } from "@/lib/http";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { recordOperatorAction } from "@/lib/audit";

const idSchema = z.uuid();

/**
 * POST /api/admin/ai-reports/{id}/resolve：AI が作った内容の報告の対応（設計判断 74）。
 * 対応済み（AI の指示や検査を直す、または通報として扱う）か、問題なしとして閉じる。
 * 利用者への連絡はしない（報告した人には、受け付けたことを画面で伝えている）
 */
export const POST = withErrorHandling(
  async (request: NextRequest, ctx: RouteContext<"/api/admin/ai-reports/[id]/resolve">) => {
    const { user: operator } = await requireOperator(request);
    const { id } = await ctx.params;
    if (!idSchema.safeParse(id).success) throw new HttpError("not_found");
    const body = await parseJsonBody(request, adminAiReportResolveRequestSchema);

    const admin = createSupabaseAdminClient();
    const { data, error } = await admin
      .from("ai_content_reports")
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
      // 見つからないのか、対応済みなのかを分けて返す
      const { data: existing, error: loadError } = await admin
        .from("ai_content_reports")
        .select("id")
        .eq("id", id)
        .maybeSingle();
      if (loadError) throw loadError;
      if (!existing) throw new HttpError("not_found");
      throw new HttpError("conflict", "この報告はすでに対応済みです。");
    }
    await recordOperatorAction(admin, operator.id, {
      action: "resolve_ai_report",
      targetType: "ai_content_report",
      targetId: id,
      detail: { decision: body.decision },
    });
    return jsonResponse<OkResponse>({ ok: true });
  },
);
