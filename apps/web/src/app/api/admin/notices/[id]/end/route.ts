import type { OkResponse } from "@sakini/shared";
import type { NextRequest } from "next/server";
import { z } from "zod";
import { requireOperator } from "@/lib/auth";
import { HttpError, jsonResponse, withErrorHandling } from "@/lib/http";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";

const idSchema = z.uuid();

/** POST /api/admin/notices/{id}/end：お知らせを終わりにする（画面に出なくなる。設計判断 69） */
export const POST = withErrorHandling(
  async (request: NextRequest, ctx: RouteContext<"/api/admin/notices/[id]/end">) => {
    const { user: operator } = await requireOperator(request);
    const { id } = await ctx.params;
    if (!idSchema.safeParse(id).success) throw new HttpError("not_found");
    const admin = createSupabaseAdminClient();
    const { data, error } = await admin
      .from("site_notices")
      .update({ ended_at: new Date().toISOString(), ended_by: operator.id })
      .eq("id", id)
      .is("ended_at", null)
      .select("id");
    if (error) throw error;
    if (!data || data.length === 0) {
      throw new HttpError("conflict", "このお知らせは、すでに終わっています。");
    }
    return jsonResponse<OkResponse>({ ok: true });
  },
);
