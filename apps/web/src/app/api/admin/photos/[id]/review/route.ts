import { PATHS, adminReviewRequestSchema, photoRequired, type OkResponse } from "@sakini/shared";
import type { NextRequest } from "next/server";
import { z } from "zod";
import { requireOperator } from "@/lib/auth";
import { publicEnv } from "@/lib/env";
import { applyFreeMonthsAsCredit, referralParties } from "@/lib/referral-rewards";
import { HttpError, jsonResponse, parseJsonBody, withErrorHandling } from "@/lib/http";
import { sendMailSafely } from "@/lib/mailer";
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
      .select("id, user_id");
    if (error) throw error;
    if (!data || data.length === 0) {
      throw new HttpError("conflict", "この写真はすでに審査済みか、削除されています。");
    }

    // 却下したら本人に知らせる。女性は顔写真が承認されるまでお相手探しが止まるため、その旨も書く
    const reviewed = data[0];
    if (body.decision === "rejected" && reviewed) {
      const [{ data: profile }, { data: emails }] = await Promise.all([
        admin.from("profiles").select("gender").eq("user_id", reviewed.user_id).maybeSingle(),
        admin.rpc("get_user_emails", { p_user_ids: [reviewed.user_id] }),
      ]);
      const female = photoRequired(profile?.gender);
      for (const { email } of emails ?? []) {
        await sendMailSafely({
          to: email,
          subject: "【サキニ】写真が承認されませんでした",
          text: [
            "ご登録いただいた写真を確認しましたが、承認できませんでした。",
            `理由：${body.rejectReason ?? "プロフィール写真として不適切"}`,
            "",
            female
              ? "女性は顔写真の登録が必要です。顔がはっきり写ったご本人の写真を登録し直してください。承認されるまで、AIマッチングは止まります。"
              : "別の写真を登録し直せます。",
            `${publicEnv.siteUrl}${PATHS.profile}?step=photos`,
          ].join("\n"),
        });
      }
    }

    // 女性の顔写真の承認で友だち紹介が成立したら、有料会員中の人には値引きを入れる
    if (body.decision === "approved" && reviewed) {
      await applyFreeMonthsAsCredit(admin, await referralParties(admin, reviewed.user_id));
    }

    return jsonResponse<OkResponse>({ ok: true });
  },
);
