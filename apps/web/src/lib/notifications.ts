import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@sakini/shared";
import { redactError } from "@sakini/shared";
import { sendMailSafely } from "@/lib/mailer";

/** 送る相手。prefecture は居住地の都道府県コード（提供エリアの外の人に文面を分ける。設計判断 144） */
type Recipient = { userId: string; email: string; displayName: string; prefecture: string | null };
type Compose = (recipient: Recipient) => { subject: string; text: string };
/**
 * 送る相手。ふだんはメールの通知をオンにした人だけ。
 * 障害などの大事なお知らせ（設計判断 69）は、オフにした人にも送る（includeOptedOut）。
 */
type Audience = { includeOptedOut?: boolean };

/** 同時に送るメールの数（配信サービスの送信の上限に当たりにくくする） */
const MAIL_CONCURRENCY = 5;
/** 全員に送るときに、一度に読む利用者の数 */
const PAGE_SIZE = 500;
/**
 * 利用者の ID で絞って読むときに、1回に渡す数。ID は URL（user_id=in.(…)）に並ぶので、
 * 多すぎると「URI too long」で読めず、だれにも送れなくなる（500人で約18KB）
 */
export const ID_CHUNK_SIZE = 100;

/**
 * メール通知を受け取る設定の利用者に送る（設定でオフにした人、利用できない状態の人には送らない）。
 * admin は service role のクライアント。呼ぶ側で利用者の認証と権限を確かめてから使う。
 */
export async function notifyUsers(
  admin: SupabaseClient<Database>,
  userIds: string[],
  compose: Compose,
  { includeOptedOut = false }: Audience = {},
): Promise<number> {
  if (userIds.length === 0) return 0;
  const queue: Recipient[] = [];
  for (let from = 0; from < userIds.length; from += ID_CHUNK_SIZE) {
    let query = admin
      .from("profiles")
      .select("user_id, display_name, prefecture")
      .in("user_id", userIds.slice(from, from + ID_CHUNK_SIZE))
      .in("status", ["active", "paused"]);
    if (!includeOptedOut) query = query.eq("email_notifications", true);
    const { data: profiles, error } = await query;
    if (error) {
      console.error("[notify] failed to load profiles", redactError(error));
      return 0;
    }
    if (!profiles || profiles.length === 0) continue;
    // メールアドレスも同じ人数ずつ読む（Data API は1回に最大1000行までしか返さず、まとめて読むと欠ける）
    const { data: emails, error: emailError } = await admin.rpc("get_user_emails", {
      p_user_ids: profiles.map((p) => p.user_id),
    });
    if (emailError) {
      console.error("[notify] failed to load emails", redactError(emailError));
      return 0;
    }
    const byId = new Map(profiles.map((p) => [p.user_id, p]));
    for (const { user_id, email } of emails ?? []) {
      const profile = byId.get(user_id);
      queue.push({
        userId: user_id,
        email,
        displayName: profile?.display_name ?? "",
        prefecture: profile?.prefecture ?? null,
      });
    }
  }
  let sent = 0;
  async function sendNext(): Promise<void> {
    for (let next = queue.shift(); next; next = queue.shift()) {
      if (await sendMailSafely({ to: next.email, ...compose(next) })) sent += 1;
    }
  }
  await Promise.all(Array.from({ length: Math.min(MAIL_CONCURRENCY, queue.length) }, sendNext));
  return sent;
}

/**
 * 登録している利用者（利用中・お休み中）の全員に送る（ふだんは、メールの通知をオフにした人には送らない）。
 * 段階の切り替えと、障害などのお知らせに使う。admin は service role のクライアント。呼ぶ側で運営者であることを確かめる。
 */
export async function notifyAllUsers(
  admin: SupabaseClient<Database>,
  compose: Compose,
  audience: Audience = {},
): Promise<number> {
  let sent = 0;
  for (let from = 0; ; from += PAGE_SIZE) {
    let query = admin.from("profiles").select("user_id").in("status", ["active", "paused"]);
    if (!audience.includeOptedOut) query = query.eq("email_notifications", true);
    const { data, error } = await query.order("user_id").range(from, from + PAGE_SIZE - 1);
    if (error) {
      console.error("[notify] failed to load users", redactError(error));
      break;
    }
    if (!data || data.length === 0) break;
    sent += await notifyUsers(
      admin,
      data.map((p) => p.user_id),
      compose,
      audience,
    );
    if (data.length < PAGE_SIZE) break;
  }
  return sent;
}
