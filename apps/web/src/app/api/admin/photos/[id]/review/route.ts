import { adminReviewRequestSchema, type OkResponse } from "@sakini/shared";
import type { NextRequest } from "next/server";
import { z } from "zod";
import { requireOperator } from "@/lib/auth";
import { HttpError, jsonResponse, parseJsonBody, withErrorHandling } from "@/lib/http";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";

const idSchema = z.uuid();

/** POST /api/admin/photos/{id}/review：写真の承認または却下。承認されるまで相手には表示しない */
export const POST = withErrorHandling(
  async (request: NextRequest, ctx: RouteContext<"/api/admin/photos/[id]/review">) => {
    const { user: operator } = await requireOperator(request);
    const { id } = await ctx.params;
    if (!idSchema.safeParse(id).success) throw new HttpError("not_found");
    const body = await parseJsonBody(request, adminReviewRequestSchema);

    const admin = createSupabaseAdminClient();
    const { data, error } = await admin
      .from("photos")
      .update({
        review_status: body.decision,
        reviewed_by: operator.id,
        reviewed_at: new Date().toISOString(),
        reject_reason: body.decision === "rejected" ? (body.rejectReason ?? null) : null,
      })
      .eq("id", id)
      .eq("review_status", "pending")
      .select("id");
    if (error) throw error;
    if (!data || data.length === 0) {
      throw new HttpError("conflict", "この写真はすでに審査済みか、削除されています。");
    }

    return jsonResponse<OkResponse>({ ok: true });
  },
);
