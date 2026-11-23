import { accountDeleteRequestSchema, type OkResponse } from "@sakini/shared";
import { requireRequestAuth } from "@/lib/auth";
import { jsonResponse, parseJsonBody, withErrorHandling } from "@/lib/http";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";

/**
 * POST /api/account/delete：退会。プロフィール、質問票、ペルソナ、写真を削除し、ログインを無効化する。
 *   * DB の削除・匿名化は purge_user_data で1トランザクションにまとめる
 *   * Storage の画像を削除する
 *   * Auth の利用者はソフト削除する（メールアドレスなどは消え、ログインできなくなる。
 *     相手側の会話ログ・メッセージの扱いが未決のため、行の参照は残す）
 */
export const POST = withErrorHandling(async (request: Request) => {
  const { user, supabase, via } = await requireRequestAuth(request);
  await parseJsonBody(request, accountDeleteRequestSchema);

  const admin = createSupabaseAdminClient();
  const { data: objects, error: purgeError } = await admin.rpc("purge_user_data", {
    p_user_id: user.id,
  });
  if (purgeError) throw purgeError;

  const byBucket = new Map<string, string[]>();
  for (const { bucket, path } of objects ?? []) {
    byBucket.set(bucket, [...(byBucket.get(bucket) ?? []), path]);
  }
  for (const [bucket, paths] of byBucket) {
    const { error } = await admin.storage.from(bucket).remove(paths);
    if (error) console.error("[account/delete] failed to remove objects", bucket, error);
  }

  const { error: deleteError } = await admin.auth.admin.deleteUser(user.id, true);
  if (deleteError) throw deleteError;

  if (via === "cookie") {
    // ブラウザのセッション Cookie を消す（サーバー側のセッションは deleteUser で無効になっている）
    await supabase.auth.signOut({ scope: "local" }).catch(() => undefined);
  }

  return jsonResponse<OkResponse>({ ok: true });
});
