import { adminTesterRequestSchema, type OkResponse } from "@sakini/shared";
import { recordOperatorAction } from "@/lib/audit";
import { requireOperator } from "@/lib/auth";
import { HttpError, jsonResponse, parseJsonBody, withErrorHandling } from "@/lib/http";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";

/**
 * POST /api/admin/test-matching/testers：挙動テストのテスト用アカウントを、登録したメールアドレスで指定する
 * （設計判断 141）。指定した人は、架空の利用者と毎晩 AIマッチングし、本物の利用者の人数・指標から外れる
 */
export const POST = withErrorHandling(async (request: Request) => {
  const { user: operator } = await requireOperator(request);
  const body = await parseJsonBody(request, adminTesterRequestSchema);

  // 運営者であることを確かめた後に、service role で探して指定する
  const admin = createSupabaseAdminClient();
  const { data: userId, error } = await admin.rpc("find_user_id_by_email", {
    p_email: body.email,
  });
  if (error) throw error;
  if (!userId) {
    throw new HttpError(
      "not_found",
      "このメールアドレスの利用者は見つかりません。先にアプリか Web で登録してください。",
    );
  }
  if (userId === operator.id) {
    throw new HttpError(
      "conflict",
      "運営者のアカウントは、テスト用アカウントにできません。別のメールアドレスで登録してください。",
    );
  }

  const { data: existing, error: readError } = await admin
    .from("review_accounts")
    .select("role")
    .eq("user_id", userId)
    .maybeSingle();
  if (readError) throw readError;
  if (existing && existing.role !== "tester") {
    throw new HttpError(
      "conflict",
      "審査用・架空の利用者のアカウントは、テスト用アカウントにできません。",
    );
  }
  if (!existing) {
    const { error: insertError } = await admin
      .from("review_accounts")
      .insert({ user_id: userId, role: "tester" });
    if (insertError) throw insertError;
  }

  await recordOperatorAction(admin, operator.id, {
    action: "change_test_account",
    targetType: "review_account",
    targetId: userId,
    targetUserId: userId,
    detail: { change: "add" },
  });
  return jsonResponse<OkResponse>({ ok: true });
});
