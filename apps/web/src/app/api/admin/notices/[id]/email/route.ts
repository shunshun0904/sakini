import type { AdminSiteNoticeEmailResponse } from "@sakini/shared";
import type { NextRequest } from "next/server";
import { z } from "zod";
import { requireOperator } from "@/lib/auth";
import { publicEnv } from "@/lib/env";
import { HttpError, jsonResponse, withErrorHandling } from "@/lib/http";
import { notifyAllUsers } from "@/lib/notifications";
import { siteNoticeMail } from "@/lib/site-notice-mail";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { recordOperatorAction } from "@/lib/audit";

const idSchema = z.uuid();

/**
 * POST /api/admin/notices/{id}/email：お知らせを、利用中・お休み中の全員にメールで知らせる（設計判断 69）。
 * 障害は大事なお知らせのため、メールの通知をオフにした人にも送る（オーナーの判断）。
 * 1つのお知らせにつき1回だけ（先に送った時刻を記録してから送るので、二度押しでも二重に送らない）。
 * 送信はこの API の中で行う（同時に5通ずつ。数千人を超えたらワーカーのジョブに移すことを考える）。
 */
export const POST = withErrorHandling(
  async (request: NextRequest, ctx: RouteContext<"/api/admin/notices/[id]/email">) => {
    const { user: operator } = await requireOperator(request);
    const { id } = await ctx.params;
    if (!idSchema.safeParse(id).success) throw new HttpError("not_found");
    const admin = createSupabaseAdminClient();

    const { data: claimed, error } = await admin
      .from("site_notices")
      .update({ emailed_at: new Date().toISOString(), emailed_by: operator.id })
      .eq("id", id)
      .is("emailed_at", null)
      .is("ended_at", null)
      .select("id, title, body");
    if (error) throw error;
    const notice = claimed?.[0];
    if (!notice) {
      throw new HttpError("conflict", "このお知らせは、すでにメールで知らせたか、終わっています。");
    }

    const sent = await notifyAllUsers(
      admin,
      ({ displayName }) =>
        siteNoticeMail({
          title: notice.title,
          body: notice.body,
          displayName,
          siteUrl: publicEnv.siteUrl,
        }),
      { includeOptedOut: true },
    );
    const { error: countError } = await admin
      .from("site_notices")
      .update({ emailed_count: sent })
      .eq("id", id);
    if (countError) console.error("[site-notice] failed to record the count", countError);
    await recordOperatorAction(admin, operator.id, {
      action: "email_notice",
      targetType: "site_notice",
      targetId: id,
      detail: { sent },
    });
    return jsonResponse<AdminSiteNoticeEmailResponse>({ sent });
  },
);
