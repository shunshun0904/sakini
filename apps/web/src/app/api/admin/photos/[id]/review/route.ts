import { PATHS, adminReviewRequestSchema, redactError, type OkResponse } from "@sakini/shared";
import type { NextRequest } from "next/server";
import { z } from "zod";
import { requireOperator } from "@/lib/auth";
import { publicEnv } from "@/lib/env";
import { HttpError, jsonResponse, parseJsonBody, withErrorHandling } from "@/lib/http";
import { sendMailSafely } from "@/lib/mailer";
import { stripStoredPhotoMetadata } from "@/lib/photo-metadata";
import { savePhotoPreview } from "@/lib/photo-preview";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { recordOperatorAction } from "@/lib/audit";

const idSchema = z.uuid();

/**
 * POST /api/admin/photos/{id}/review：写真の承認または却下。承認されるまで相手には表示しない。
 * 承認するときは、先に写真の位置情報などのメタデータを消す（消せなければ承認しない）。
 * 承認したら、さがすに出す、ぼかした写真も作る（作れなくても承認はする。一覧を開いたときに作り直す。
 * 設計判断 122）。
 */
export const POST = withErrorHandling(
  async (request: NextRequest, ctx: RouteContext<"/api/admin/photos/[id]/review">) => {
    const { user: operator } = await requireOperator(request);
    const { id } = await ctx.params;
    if (!idSchema.safeParse(id).success) throw new HttpError("not_found");
    const body = await parseJsonBody(request, adminReviewRequestSchema);

    const admin = createSupabaseAdminClient();
    let stripped: Buffer | null = null;
    if (body.decision === "approved") {
      const { data: pending, error: pendingError } = await admin
        .from("photos")
        .select("storage_path")
        .eq("id", id)
        .eq("review_status", "pending")
        .maybeSingle();
      if (pendingError) throw pendingError;
      if (!pending) {
        throw new HttpError("conflict", "この写真はすでに審査済みか、削除されています。");
      }
      try {
        stripped = await stripStoredPhotoMetadata(admin, pending.storage_path);
      } catch (stripError) {
        console.error("[admin/photo-review] failed to strip metadata", stripError);
        throw new HttpError(
          "internal_error",
          "写真の位置情報を消せなかったため、承認できませんでした。もう一度お試しください。",
        );
      }
    }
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

    const reviewed = data[0];
    if (stripped) {
      await savePhotoPreview(admin, id, stripped).catch((previewError: unknown) => {
        console.error("[admin/photo-review] failed to make a preview", redactError(previewError));
      });
    }

    // 却下したら本人に知らせる（写真は男女とも任意。登録し直すと、充実度にも数えられる）
    if (body.decision === "rejected" && reviewed) {
      const { data: emails } = await admin.rpc("get_user_emails", {
        p_user_ids: [reviewed.user_id],
      });
      for (const { email } of emails ?? []) {
        await sendMailSafely({
          to: email,
          subject: "【Sakini】写真が承認されませんでした",
          text: [
            "ご登録いただいた写真を確認しましたが、承認できませんでした。",
            `理由：${body.rejectReason ?? "プロフィール写真として不適切"}`,
            "",
            "別の写真を登録し直せます。AIマッチングしたお相手は、写真とプロフィールを見て「いいね」を決めます。1枚目は、顔がわかるご本人の写真がおすすめです。",
            `${publicEnv.siteUrl}${PATHS.profile}?step=photos`,
          ].join("\n"),
        });
      }
    }

    await recordOperatorAction(admin, operator.id, {
      action: "review_photo",
      targetType: "photo",
      targetId: id,
      targetUserId: reviewed?.user_id ?? null,
      detail: { decision: body.decision },
    });
    return jsonResponse<OkResponse>({ ok: true });
  },
);
