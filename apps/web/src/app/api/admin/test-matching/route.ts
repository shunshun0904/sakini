import { adminTestMatchingRequestSchema, type OkResponse } from "@sakini/shared";
import { recordOperatorAction } from "@/lib/audit";
import { requireOperator } from "@/lib/auth";
import { HttpError, jsonResponse, parseJsonBody, withErrorHandling } from "@/lib/http";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";

/**
 * PUT /api/admin/test-matching：事前登録の間の挙動テスト（設計判断 141）を入り切りする。
 * オンの間は、毎晩の処理が、架空の利用者とテスト用アカウントのあいだだけで AIマッチングをする
 * （事前登録の間だけ。本物の利用者には何もしない）
 */
export const PUT = withErrorHandling(async (request: Request) => {
  const { user: operator } = await requireOperator(request);
  const body = await parseJsonBody(request, adminTestMatchingRequestSchema);

  // 運営者であることを確かめた後に、service role で切り替える
  const admin = createSupabaseAdminClient();
  const { data, error } = await admin
    .from("service_settings")
    .update({ value: body.enabled, updated_by: operator.id })
    .eq("key", "test_matching")
    .select("key")
    .maybeSingle();
  if (error) throw error;
  if (!data) {
    throw new HttpError(
      "conflict",
      "挙動テストの設定がありません。DB のマイグレーションを当ててから、もう一度お試しください。",
    );
  }

  await recordOperatorAction(admin, operator.id, {
    action: "change_test_matching",
    targetType: "service_setting",
    targetId: "test_matching",
    detail: { enabled: body.enabled },
  });
  return jsonResponse<OkResponse>({ ok: true });
});
