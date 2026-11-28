import {
  adminAreasRequestSchema,
  formatServiceArea,
  prefectureName,
  type AdminAreasResponse,
} from "@sakini/shared";
import { requireOperator } from "@/lib/auth";
import { publicEnv } from "@/lib/env";
import { jsonResponse, parseJsonBody, withErrorHandling } from "@/lib/http";
import { sendMailSafely } from "@/lib/mailer";
import { ID_CHUNK_SIZE } from "@/lib/notifications";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { recordOperatorAction } from "@/lib/audit";

/**
 * PUT /api/admin/areas：提供エリアを更新し、新たに対象になった待機リストの利用者へ通知する。
 * 通知した利用者は onboarding に戻し、年齢確認から手続きを再開できるようにする。
 */
export const PUT = withErrorHandling(async (request: Request) => {
  const { user: operator } = await requireOperator(request);
  const body = await parseJsonBody(request, adminAreasRequestSchema);
  const prefectures = [...body.prefectures].sort();

  const admin = createSupabaseAdminClient();
  const { error: updateError } = await admin
    .from("service_settings")
    .update({ value: prefectures, updated_by: operator.id })
    .eq("key", "service_area_prefectures");
  if (updateError) throw updateError;

  const { data: waiting, error: waitError } = await admin
    .from("profiles")
    .update({ status: "onboarding" })
    .eq("status", "waitlisted")
    .in("prefecture", prefectures)
    .select("user_id, prefecture");
  if (waitError) throw waitError;

  let notified = 0;
  if (waiting && waiting.length > 0) {
    // メールアドレスは100人ずつ読む（Data API は1回に最大1000行までしか返さず、まとめて読むと欠ける）
    const emails: { user_id: string; email: string }[] = [];
    for (let from = 0; from < waiting.length; from += ID_CHUNK_SIZE) {
      const { data, error: emailError } = await admin.rpc("get_user_emails", {
        p_user_ids: waiting.slice(from, from + ID_CHUNK_SIZE).map((w) => w.user_id),
      });
      if (emailError) throw emailError;
      emails.push(...(data ?? []));
    }
    const prefectureByUser = new Map(waiting.map((w) => [w.user_id, w.prefecture]));
    for (const { user_id, email } of emails) {
      const sent = await sendMailSafely({
        to: email,
        subject: "【Sakini】お住まいの地域で提供を始めました",
        text: [
          `${prefectureName(prefectureByUser.get(user_id)) ?? "お住まいの地域"}でSakiniの提供を始めました。`,
          `現在の提供エリア：${formatServiceArea(prefectures)}`,
          "",
          "次のページから、年齢確認とプロフィールの登録に進めます。",
          `${publicEnv.siteUrl}/onboarding`,
        ].join("\n"),
      });
      if (sent) notified += 1;
    }
  }

  await recordOperatorAction(admin, operator.id, {
    action: "change_service_area",
    targetType: "service_setting",
    targetId: "service_area_prefectures",
    detail: { prefectures, notifiedWaitlistUsers: notified },
  });
  return jsonResponse<AdminAreasResponse>({ prefectures, notifiedWaitlistUsers: notified });
});
