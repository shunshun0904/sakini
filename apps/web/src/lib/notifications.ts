import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@sakini/shared";
import { sendMailSafely } from "@/lib/mailer";

type Recipient = { userId: string; email: string; displayName: string };
type Compose = (recipient: Recipient) => { subject: string; text: string };

/** 同時に送るメールの数（配信サービスの送信の上限に当たりにくくする） */
const MAIL_CONCURRENCY = 5;
/** 全員に送るときに、一度に読む利用者の数 */
const PAGE_SIZE = 500;

/**
 * メール通知を受け取る設定の利用者に送る（設定でオフにした人、利用できない状態の人には送らない）。
 * admin は service role のクライアント。呼ぶ側で利用者の認証と権限を確かめてから使う。
 */
export async function notifyUsers(
  admin: SupabaseClient<Database>,
  userIds: string[],
  compose: Compose,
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
  const queue = [...(emails ?? [])];
  let sent = 0;
  async function sendNext(): Promise<void> {
    for (let next = queue.shift(); next; next = queue.shift()) {
      const { user_id, email } = next;
      const mail = compose({ userId: user_id, email, displayName: names.get(user_id) ?? "" });
      if (await sendMailSafely({ to: email, ...mail })) sent += 1;
    }
  }
  await Promise.all(Array.from({ length: Math.min(MAIL_CONCURRENCY, queue.length) }, sendNext));
  return sent;
}

/**
 * 登録している利用者（利用中・お休み中）の全員に送る（メールの通知をオフにした人には送らない）。
 * 段階の切り替えのお知らせに使う。admin は service role のクライアント。呼ぶ側で運営者であることを確かめる。
 */
export async function notifyAllUsers(
  admin: SupabaseClient<Database>,
  compose: Compose,
): Promise<number> {
  let sent = 0;
  for (let from = 0; ; from += PAGE_SIZE) {
    const { data, error } = await admin
      .from("profiles")
      .select("user_id")
      .eq("email_notifications", true)
      .in("status", ["active", "paused"])
      .order("user_id")
      .range(from, from + PAGE_SIZE - 1);
    if (error) {
      console.error("[notify] failed to load users", error);
      break;
    }
    if (!data || data.length === 0) break;
    sent += await notifyUsers(
      admin,
      data.map((p) => p.user_id),
      compose,
    );
    if (data.length < PAGE_SIZE) break;
  }
  return sent;
}
