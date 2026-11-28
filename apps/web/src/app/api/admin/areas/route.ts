import {
  adminAreasRequestSchema,
  formatServiceArea,
  prefectureName,
  type AdminAreasResponse,
} from "@sakini/shared";
import { areaStartedMail } from "@/lib/area-mail";
import { requireOperator } from "@/lib/auth";
import { publicEnv } from "@/lib/env";
import { jsonResponse, parseJsonBody, withErrorHandling } from "@/lib/http";
import { sendMailSafely } from "@/lib/mailer";
import { ID_CHUNK_SIZE, notifyUsers } from "@/lib/notifications";
import { getServicePhase } from "@/lib/service-phase";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { recordOperatorAction } from "@/lib/audit";

/** 利用中の人を読むときに、1回に読む行数（Supabase の API が1回に返す行の上限） */
const PAGE_SIZE = 1000;

/**
 * PUT /api/admin/areas：提供エリアを更新し、新たに対象になった待機リストの利用者へ通知する。
 * 通知した利用者は onboarding に戻し、年齢確認から手続きを再開できるようにする。
 * 新しく入った地域で、すでに利用中・お休み中の人（事前登録の間に全国で登録した人など）にも、
 * AIマッチングを始めたことを知らせる（メールの通知がオンの人だけ。事前登録の間は送らない。設計判断 144）。
 */
export const PUT = withErrorHandling(async (request: Request) => {
  const { user: operator } = await requireOperator(request);
  const body = await parseJsonBody(request, adminAreasRequestSchema);
  const prefectures = [...body.prefectures].sort();

  const admin = createSupabaseAdminClient();
  // 前の提供エリア（新しく入った地域を知るため）
  const { data: before, error: beforeError } = await admin
    .from("service_settings")
    .select("value")
    .eq("key", "service_area_prefectures")
    .maybeSingle();
  if (beforeError) throw beforeError;
  const previous = Array.isArray(before?.value) ? (before.value as string[]) : [];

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

  // 新しく入った地域で、すでに利用中・お休み中の人に知らせる（設計判断 144）
  const added = prefectures.filter((code) => !previous.includes(code));
  let notifiedMembers = 0;
  if (added.length > 0 && (await getServicePhase()) !== "prelaunch") {
    const members: string[] = [];
    for (let from = 0; ; from += PAGE_SIZE) {
      const { data, error: membersError } = await admin
        .from("profiles")
        .select("user_id")
        .in("status", ["active", "paused"])
        .in("prefecture", added)
        .order("user_id")
        .range(from, from + PAGE_SIZE - 1);
      if (membersError) throw membersError;
      members.push(...(data ?? []).map((row) => row.user_id));
      if (!data || data.length < PAGE_SIZE) break;
    }
    notifiedMembers = await notifyUsers(admin, members, ({ displayName, prefecture }) =>
      areaStartedMail({
        displayName,
        prefecture,
        serviceArea: prefectures,
        siteUrl: publicEnv.siteUrl,
      }),
    );
  }

  await recordOperatorAction(admin, operator.id, {
    action: "change_service_area",
    targetType: "service_setting",
    targetId: "service_area_prefectures",
    detail: { prefectures, notifiedWaitlistUsers: notified, notifiedMembers },
  });
  return jsonResponse<AdminAreasResponse>({
    prefectures,
    notifiedWaitlistUsers: notified,
    notifiedMembers,
  });
});
