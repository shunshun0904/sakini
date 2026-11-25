import { accountDeleteRequestSchema, redactError, type OkResponse } from "@sakini/shared";
import { requireRequestAuth } from "@/lib/auth";
import { getStripe } from "@/lib/billing";
import { getGooglePlay } from "@/lib/google-play";
import { removeIdDocumentImages } from "@/lib/id-documents";
import { HttpError, jsonResponse, parseJsonBody, withErrorHandling } from "@/lib/http";
import { enforceRateLimit } from "@/lib/rate-limit";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";

/**
 * POST /api/account/delete：退会。プロフィール、質問票、ペルソナ、写真を削除し、ログインを無効化する。
 *   * 有料会員なら、先に定期購読を止める（退会の後に請求が続かないように）
 *   * DB の削除・匿名化は purge_user_data で1トランザクションにまとめる
 *   * Storage の画像を削除する
 *   * Auth の利用者はソフト削除する（メールアドレスなどは消え、ログインできなくなる。
 *     相手側の会話ログ・メッセージの扱いが未決のため、行の参照は残す）
 *   * 退会の理由（任意）は、退会が済んでから、利用者と結び付けずに残す（設計判断 94）
 */
export const POST = withErrorHandling(async (request: Request) => {
  const { user, supabase, via } = await requireRequestAuth(request);
  const body = await parseJsonBody(request, accountDeleteRequestSchema);
  await enforceRateLimit("accountDelete", user.id);

  const admin = createSupabaseAdminClient();
  await cancelSubscription(admin, user.id);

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
  // 申請に使われなかった書類・自撮りの画像（途中で失敗した申請の分）も消す
  await removeIdDocumentImages(admin, user.id);

  const { error: deleteError } = await admin.auth.admin.deleteUser(user.id, true);
  if (deleteError) throw deleteError;

  if (via === "cookie") {
    // ブラウザのセッション Cookie を消す（サーバー側のセッションは deleteUser で無効になっている）
    await supabase.auth.signOut({ scope: "local" }).catch(() => undefined);
  }

  await saveWithdrawalReasons(admin, body.reasons ?? [], body.comment ?? "");
  return jsonResponse<OkResponse>({ ok: true });
});

/**
 * 退会の理由を残す（利用者と結び付けない。選ばず書かなければ何も残さない）。
 * 退会は済んでいるので、残せなくても退会の結果は変えない（記録だけ）
 */
async function saveWithdrawalReasons(
  admin: ReturnType<typeof createSupabaseAdminClient>,
  reasons: readonly string[],
  comment: string,
): Promise<void> {
  if (reasons.length === 0 && !comment) return;
  const { error } = await admin
    .from("feedback")
    .insert({ source: "withdrawal", reasons: [...new Set(reasons)], body: comment || null });
  if (error) console.error("[account/delete] failed to save reasons", redactError(error));
}

/**
 * 定期購読がまだ続いていれば、すぐに解約する。Stripe 側ですでに終わっていれば何もしない。
 * Google Play で申し込んだ人は、次の支払いを止める（設計判断 106。自動更新をすでに止めていれば何もしない）
 */
async function cancelSubscription(
  admin: ReturnType<typeof createSupabaseAdminClient>,
  userId: string,
): Promise<void> {
  const { data, error } = await admin
    .from("subscriptions")
    .select("provider, subscription_id, status, cancel_at_period_end")
    .eq("user_id", userId)
    .maybeSingle();
  if (error) throw error;
  if (!data?.subscription_id || ["canceled", "incomplete_expired"].includes(data.status)) return;

  const failed = "有料会員の解約ができなかったため、退会できませんでした。お問い合わせください。";
  if (data.provider === "google_play") {
    if (data.cancel_at_period_end) return;
    const play = getGooglePlay();
    if (!play) throw new HttpError("internal_error", failed);
    try {
      await play.cancel(data.subscription_id);
    } catch (e) {
      console.error("[account/delete] failed to cancel the Google Play subscription", e);
      throw new HttpError("internal_error", failed);
    }
    await admin.from("subscriptions").update({ cancel_at_period_end: true }).eq("user_id", userId);
    return;
  }

  const stripe = getStripe();
  if (!stripe) throw new HttpError("internal_error", failed);
  try {
    await stripe.subscriptions.cancel(data.subscription_id);
  } catch (e) {
    const code = (e as { code?: string }).code;
    if (code !== "resource_missing") {
      console.error("[account/delete] failed to cancel subscription", e);
      throw new HttpError("internal_error", failed);
    }
  }
  await admin.from("subscriptions").update({ status: "canceled" }).eq("user_id", userId);
}
