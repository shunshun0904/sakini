import { adminModerationRequestSchema, PATHS, type OkResponse } from "@sakini/shared";
import type { NextRequest } from "next/server";
import { requireOperator } from "@/lib/auth";
import { publicEnv } from "@/lib/env";
import { HttpError, jsonResponse, parseJsonBody, withErrorHandling } from "@/lib/http";
import { sendMailSafely } from "@/lib/mailer";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { recordOperatorAction } from "@/lib/audit";

type Admin = ReturnType<typeof createSupabaseAdminClient>;

/**
 * POST /api/admin/moderation：運営による非表示（設計判断 65。設計書「禁止誘引行為の削除」）。
 *   hide_message / restore_message：メッセージを非表示にする・元に戻す（元の本文は運営だけが見られる）
 *   hide_photo：写真を非表示にする（審査の状態を却下にする）。本人にメールで知らせる
 *   reset_display_name：表示名（ニックネーム）を初期化する（あなたのAIは夜のバッチで作り直される）。本人にメールで知らせる
 *   request_reverification：本人確認（年齢確認の書類と自撮り）のやり直しを頼む（設計判断 83）。本人にメールで知らせる
 * どれも、誰が・いつ・何を・なぜを moderation_actions に残す。
 */
export const POST = withErrorHandling(async (request: NextRequest) => {
  const { user: operator } = await requireOperator(request);
  const body = await parseJsonBody(request, adminModerationRequestSchema);
  const admin = createSupabaseAdminClient();
  const common = {
    p_operator: operator.id,
    p_reason: body.reason ?? (body.reportId ? "通報への対応" : "運営の判断"),
    p_report_id: body.reportId,
  };

  switch (body.action) {
    case "hide_message":
      await call(admin.rpc("moderation_hide_message", { p_message_id: body.targetId, ...common }));
      break;
    case "restore_message":
      await call(
        admin.rpc("moderation_restore_message", { p_message_id: body.targetId, ...common }),
      );
      break;
    case "hide_photo": {
      const { data: photo, error } = await admin
        .from("photos")
        .select("user_id")
        .eq("id", body.targetId)
        .maybeSingle();
      if (error) throw error;
      if (!photo) throw new HttpError("not_found");
      await call(admin.rpc("moderation_hide_photo", { p_photo_id: body.targetId, ...common }));
      await notifyOwner(admin, photo.user_id, {
        subject: "【Sakini】プロフィールの写真を非表示にしました",
        lines: [
          "利用規約に基づき、あなたのプロフィールの写真を1枚、非表示にしました。",
          "お相手には表示されません。「プロフィールと写真を編集」から、別の写真を登録できます。",
          "",
          `${publicEnv.siteUrl}${PATHS.profile}`,
        ],
      });
      break;
    }
    case "reset_display_name":
      await call(
        admin.rpc("moderation_reset_display_name", { p_user_id: body.targetId, ...common }),
      );
      await notifyOwner(admin, body.targetId, {
        subject: "【Sakini】ニックネームを初期化しました",
        lines: [
          "利用規約に基づき、あなたのニックネームを初期化しました。",
          "お相手には、新しいニックネームを登録するまで「お相手」と表示されます。",
          "「プロフィールと写真を編集」から、新しいニックネームを登録してください。",
          "",
          `${publicEnv.siteUrl}${PATHS.profile}`,
        ],
      });
      break;
    case "request_reverification":
      await call(
        admin.rpc("moderation_request_reverification", { p_user_id: body.targetId, ...common }),
      );
      await notifyOwner(admin, body.targetId, {
        subject: "【Sakini】本人確認のやり直しのお願い",
        lines: [
          "プロフィールの写真がご本人のものかを確かめるため、本人確認（年齢確認）のやり直しをお願いしています。",
          "お手数ですが、次のページから、年齢と生年月日がわかる書類と、自撮り（顔認証）をもう一度提出してください。",
          "運営が確かめ終わるまで、AIマッチングとメッセージはお休みになります。",
          "",
          `${publicEnv.siteUrl}${PATHS.age}`,
        ],
      });
      break;
  }
  await recordOperatorAction(admin, operator.id, {
    action: "moderation",
    targetType:
      body.action === "hide_photo"
        ? "photo"
        : body.action.endsWith("_message")
          ? "message"
          : "user",
    targetId: body.targetId,
    targetUserId:
      body.action === "reset_display_name" || body.action === "request_reverification"
        ? body.targetId
        : null,
    detail: { kind: body.action, ...(body.reportId ? { reportId: body.reportId } : {}) },
  });
  return jsonResponse<OkResponse>({ ok: true });
});

async function call(promise: PromiseLike<{ error: { code?: string } | null }>): Promise<void> {
  const { error } = await promise;
  if (!error) return;
  if (error.code === "P0002") throw new HttpError("not_found");
  throw error;
}

async function notifyOwner(
  admin: Admin,
  userId: string,
  mail: { subject: string; lines: string[] },
): Promise<void> {
  const { data } = await admin.rpc("get_user_emails", { p_user_ids: [userId] });
  for (const { email } of data ?? []) {
    await sendMailSafely({
      to: email,
      subject: mail.subject,
      text: [...mail.lines, "", "お心当たりがない場合は、お問い合わせください。"].join("\n"),
    });
  }
}
