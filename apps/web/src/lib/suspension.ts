import "server-only";
import { publicEnv } from "@/lib/env";
import { sendMailSafely } from "@/lib/mailer";
import type { SupabaseAdminClient } from "@/lib/supabase/admin";

/**
 * 利用停止にし、本人にメールで知らせる（通報と、会話の不適切な内容の対応で使う）。
 * DB の suspend_user が、その人のマッチを終了し、提案を期限切れにし、未実行の会話を取り消す。
 * 呼ぶ前に、運営者であることを確かめておくこと
 */
export async function suspendUserAndNotify(
  admin: SupabaseAdminClient,
  userId: string,
): Promise<void> {
  const { error } = await admin.rpc("suspend_user", { p_user_id: userId });
  if (error) throw error;
  const { data: emails } = await admin.rpc("get_user_emails", { p_user_ids: [userId] });
  for (const { email } of emails ?? []) {
    await sendMailSafely({
      to: email,
      subject: "【Sakini】ご利用の停止について",
      text: [
        "利用規約に基づき、あなたのアカウントのご利用を停止しました。",
        "成立していた本マッチングと、回答前のAIマッチングは終了しています。",
        "",
        "お心当たりがない場合は、お問い合わせください。",
        `${publicEnv.siteUrl}/contact`,
      ].join("\n"),
    });
  }
}
