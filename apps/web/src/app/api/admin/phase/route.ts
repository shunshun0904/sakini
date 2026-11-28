import {
  adminPhaseRequestSchema,
  phaseAnnouncementKind,
  toServicePhase,
  type AdminPhaseResponse,
} from "@sakini/shared";
import { requireOperator } from "@/lib/auth";
import { publicEnv } from "@/lib/env";
import { jsonResponse, parseJsonBody, withErrorHandling } from "@/lib/http";
import { notifyAllUsers } from "@/lib/notifications";
import { phaseAnnouncementMail } from "@/lib/phase-announcement";
import { getServiceArea } from "@/lib/service-area";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { recordOperatorAction } from "@/lib/audit";

// 登録している利用者へのお知らせを送り終えるまで待つ（人数が多いと時間がかかる）。
// AWS ではロードバランサーの待ち時間（infra/terraform の alb_idle_timeout、300秒）をこれに合わせている
export const maxDuration = 300;

/**
 * PUT /api/admin/phase：サービスの段階（事前登録・β版・正式公開）を切り替える。
 * 事前登録の間に受け取った友だち紹介の特典（AIの会話）は、DB の set_service_phase() が数え直す。
 * β版の公開と正式公開のときは、選べば登録している利用者にメールで知らせる。
 */
export const PUT = withErrorHandling(async (request: Request) => {
  const { user: operator } = await requireOperator(request);
  const body = await parseJsonBody(request, adminPhaseRequestSchema);

  // 運営者であることを確かめた後に、service role で切り替える
  const admin = createSupabaseAdminClient();
  const { data, error } = await admin.rpc("set_service_phase", {
    p_phase: body.phase,
    p_operator: operator.id,
  });
  if (error) throw error;
  const previous = toServicePhase(data);

  const kind = body.notify ? phaseAnnouncementKind(previous, body.phase) : null;
  // 提供エリアの外の人には、その地域は準備中と書く（β版は首都圏から。設計判断 144）
  const serviceArea = kind ? await getServiceArea() : [];
  const notifiedUsers = kind
    ? await notifyAllUsers(admin, ({ displayName, prefecture }) =>
        phaseAnnouncementMail({
          kind,
          fromPrelaunch: previous === "prelaunch",
          displayName,
          siteUrl: publicEnv.siteUrl,
          prefecture,
          serviceArea,
        }),
      )
    : 0;

  await recordOperatorAction(admin, operator.id, {
    action: "change_service_phase",
    targetType: "service_setting",
    targetId: "service_phase",
    detail: { from: previous, to: body.phase, notifiedUsers },
  });
  return jsonResponse<AdminPhaseResponse>({ phase: body.phase, previous, notifiedUsers });
});
