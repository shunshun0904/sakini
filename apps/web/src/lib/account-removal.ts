import { getStripe } from "@/lib/billing";
import { getGooglePlay } from "@/lib/google-play";
import { HttpError } from "@/lib/http";
import { removeIdDocumentImages } from "@/lib/id-documents";
import type { createSupabaseAdminClient } from "@/lib/supabase/admin";

type AdminClient = ReturnType<typeof createSupabaseAdminClient>;

/**
 * 登録の内容を消し、ログインできなくする。退会と、年齢確認で18歳未満と分かったとき（設計判断 135）で共通。
 *   * DB の削除・匿名化は purge_user_data で1トランザクションにまとめる（プロフィール・質問票・ペルソナ・写真など）
 *   * Storage の画像を削除する（申請に使われなかった書類・自撮りの画像も）
 *   * Auth の利用者はソフト削除する（メールアドレスなどは消え、ログインできなくなる。
 *     相手側の会話ログ・メッセージの扱いが未決のため、行の参照は残す）
 * 呼ぶ前に、運営者か本人であることを確かめ、定期購読を止めておく（cancelSubscription）
 */
export async function removeAccountData(admin: AdminClient, userId: string): Promise<void> {
  const { data: objects, error: purgeError } = await admin.rpc("purge_user_data", {
    p_user_id: userId,
  });
  if (purgeError) throw purgeError;

  const byBucket = new Map<string, string[]>();
  for (const { bucket, path } of objects ?? []) {
    byBucket.set(bucket, [...(byBucket.get(bucket) ?? []), path]);
  }
  for (const [bucket, paths] of byBucket) {
    const { error } = await admin.storage.from(bucket).remove(paths);
    if (error) console.error("[account-removal] failed to remove objects", bucket, error);
  }
  // 申請に使われなかった書類・自撮りの画像（途中で失敗した申請の分）も消す
  await removeIdDocumentImages(admin, userId);

  const { error: deleteError } = await admin.auth.admin.deleteUser(userId, true);
  if (deleteError) throw deleteError;
}

/**
 * 定期購読がまだ続いていれば、すぐに解約する。Stripe 側ですでに終わっていれば何もしない。
 * Google Play で申し込んだ人は、次の支払いを止める（設計判断 106。自動更新をすでに止めていれば何もしない）。
 * 止められなければ、登録の内容を消す前に止める（消した後に請求が続かないように）
 */
export async function cancelSubscription(admin: AdminClient, userId: string): Promise<void> {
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
      console.error("[account-removal] failed to cancel the Google Play subscription", e);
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
      console.error("[account-removal] failed to cancel subscription", e);
      throw new HttpError("internal_error", failed);
    }
  }
  await admin.from("subscriptions").update({ status: "canceled" }).eq("user_id", userId);
}
