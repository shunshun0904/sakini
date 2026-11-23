import { STORAGE_BUCKETS, adminReviewRequestSchema, type OkResponse } from "@sakini/shared";
import type { NextRequest } from "next/server";
import { z } from "zod";
import { requireOperator } from "@/lib/auth";
import { HttpError, jsonResponse, parseJsonBody, withErrorHandling } from "@/lib/http";
import { sendMailSafely } from "@/lib/mailer";
import { publicEnv } from "@/lib/env";
import { applyFreeMonthsAsCredit, referralParties } from "@/lib/referral-rewards";
import { getServicePhase } from "@/lib/service-phase";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";

const idSchema = z.uuid();

/**
 * POST /api/admin/age-verifications/{id}/review：承認または却下。
 * 承認時に profiles.age_verified_at を更新し、どちらの場合も身分証の画像を削除する（審査記録は残す）。
 */
export const POST = withErrorHandling(
  async (request: NextRequest, ctx: RouteContext<"/api/admin/age-verifications/[id]/review">) => {
    const { user: operator } = await requireOperator(request);
    const { id } = await ctx.params;
    if (!idSchema.safeParse(id).success) throw new HttpError("not_found");
    const body = await parseJsonBody(request, adminReviewRequestSchema);

    const admin = createSupabaseAdminClient();
    const { data, error } = await admin.rpc("review_age_verification", {
      p_verification_id: id,
      p_reviewer_id: operator.id,
      p_decision: body.decision,
      ...(body.rejectReason ? { p_reject_reason: body.rejectReason } : {}),
    });
    if (error) {
      if (error.code === "P0002") throw new HttpError("not_found");
      if (error.code === "55000") throw new HttpError("conflict", "この申請はすでに審査済みです。");
      if (error.message.includes("under 18")) {
        throw new HttpError(
          "precondition_failed",
          "申告された生年月日では18歳未満のため承認できません。",
        );
      }
      if (error.code === "22023") throw new HttpError("validation_error", error.message);
      throw error;
    }

    const reviewed = data?.[0];
    if (!reviewed) throw new HttpError("not_found");

    // 審査が済んだら画像を削除する
    if (reviewed.storage_path) {
      const { error: removeError } = await admin.storage
        .from(STORAGE_BUCKETS.idDocuments)
        .remove([reviewed.storage_path]);
      if (removeError) {
        console.error("[admin/age-review] failed to remove image", removeError);
      } else {
        await admin
          .from("age_verifications")
          .update({ storage_path: null, image_deleted_at: new Date().toISOString() })
          .eq("id", id);
      }
    }

    const { data: emails } = await admin.rpc("get_user_emails", { p_user_ids: [reviewed.user_id] });
    const to = emails?.[0]?.email;
    if (to) {
      const approved = body.decision === "approved";
      // 事前登録の間は、AIマッチングはβ版の公開から始まる
      const prelaunch = approved && (await getServicePhase()) === "prelaunch";
      await sendMailSafely({
        to,
        subject: approved
          ? "【サキニ】年齢確認が完了しました"
          : "【サキニ】年齢確認をやり直してください",
        text: approved
          ? [
              "年齢確認が完了しました。",
              prelaunch
                ? "登録の手続きが済んでいれば、β版の公開の日からAIマッチングが始まります（女性は、顔写真の確認も済んでいることが必要です）。β版を公開したら、メールでお知らせします。"
                : "登録の手続きが済んでいれば、今夜からAIマッチングが始まります（女性は、顔写真の確認が済んでから始まります）。",
              "",
              `${publicEnv.siteUrl}/home`,
            ].join("\n")
          : [
              "提出いただいた書類では年齢を確認できませんでした。",
              `理由：${body.rejectReason ?? ""}`,
              "",
              "お手数ですが、次のページから書類を提出し直してください。",
              `${publicEnv.siteUrl}/onboarding/age`,
            ].join("\n"),
      });
    }

    // 友だち紹介が成立したら（特典は DB のトリガーで作られる）、有料会員中の人には値引きを入れる
    if (body.decision === "approved") {
      await applyFreeMonthsAsCredit(admin, await referralParties(admin, reviewed.user_id));
    }

    return jsonResponse<OkResponse>({ ok: true });
  },
);
