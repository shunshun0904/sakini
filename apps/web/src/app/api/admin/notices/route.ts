import { adminSiteNoticeRequestSchema, type AdminSiteNoticeResponse } from "@sakini/shared";
import type { NextRequest } from "next/server";
import { requireOperator } from "@/lib/auth";
import { HttpError, jsonResponse, parseJsonBody, withErrorHandling } from "@/lib/http";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { recordOperatorAction } from "@/lib/audit";

/**
 * POST /api/admin/notices：障害などのお知らせを出す（設計判断 69）。
 * 出していたお知らせは終わりにする（画面に出るのは、いつも1つ）。メールは別に「メールで知らせる」で送る。
 */
export const POST = withErrorHandling(async (request: NextRequest) => {
  const { user: operator } = await requireOperator(request);
  const body = await parseJsonBody(request, adminSiteNoticeRequestSchema);
  const admin = createSupabaseAdminClient();
  const { data, error } = await admin.rpc("post_site_notice", {
    p_title: body.title,
    p_body: body.body,
    p_operator: operator.id,
  });
  if (error) throw error;
  if (!data) throw new HttpError("internal_error");
  await recordOperatorAction(admin, operator.id, {
    action: "create_notice",
    targetType: "site_notice",
    targetId: data,
  });
  return jsonResponse<AdminSiteNoticeResponse>({ id: data }, 201);
});
