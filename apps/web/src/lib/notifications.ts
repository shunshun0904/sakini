import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@sakini/shared";
import { sendMailSafely } from "@/lib/mailer";

type Recipient = { userId: string; email: string; displayName: string };

/**
 * メール通知を受け取る設定の利用者に送る（設定でオフにした人、利用できない状態の人には送らない）。
 * admin は service role のクライアント。呼ぶ側で利用者の認証と権限を確かめてから使う。
 */
export async function notifyUsers(
  admin: SupabaseClient<Database>,
  userIds: string[],
  compose: (recipient: Recipient) => { subject: string; text: string },
): Promise<number> {
  if (userIds.length === 0) return 0;
  const { data: profiles, error } = await admin
    .from("profiles")
    .select("user_id, display_name")
    .in("user_id", userIds)
    .eq("email_notifications", true)
    .in("status", ["active", "paused"]);
  if (error) {
    console.error("[notify] failed to load profiles", error);
    return 0;
  }
  if (!profiles || profiles.length === 0) return 0;

  const { data: emails, error: emailError } = await admin.rpc("get_user_emails", {
    p_user_ids: profiles.map((p) => p.user_id),
  });
  if (emailError) {
    console.error("[notify] failed to load emails", emailError);
    return 0;
  }
  const names = new Map(profiles.map((p) => [p.user_id, p.display_name ?? ""]));
  let sent = 0;
  for (const { user_id, email } of emails ?? []) {
    const mail = compose({ userId: user_id, email, displayName: names.get(user_id) ?? "" });
    if (await sendMailSafely({ to: email, ...mail })) sent += 1;
  }
  return sent;
}
