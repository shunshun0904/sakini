import "server-only";
import * as Sentry from "@sentry/nextjs";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database, Json } from "@sakini/shared";
import { redactError } from "@sakini/shared";

/**
 * 運営者の操作の記録（設計判断 85）。誰が・いつ・何を・どれに、を operator_audit_log に残す。
 * 中身（本文・画像・メールアドレス）は残さない。記録に失敗しても操作そのものは止めない（ログと Sentry で知らせる）
 */
export const OPERATOR_ACTION_LABELS = {
  view_age_documents: "身分証と自撮りを見た",
  view_report: "通報（メッセージを含む）を見た",
  view_message_cautions: "注意のメッセージを見た",
  view_session: "AIどうしの会話を見た",
  view_agent_monitoring: "AIの様子を見た",
  view_ai_popularity: "AIのモテと本人のモテを見た",
  review_age_verification: "年齢確認を審査した",
  reset_age_retry: "年齢確認の出し直しの回数を戻した",
  review_photo: "写真を審査した",
  resolve_report: "通報に対応した",
  suspend_user: "利用停止にした",
  resolve_ai_report: "AIの報告に対応した",
  review_message_caution: "注意のメッセージを確かめた",
  moderation: "非表示・本人確認のやり直し",
  change_service_area: "提供エリアを変えた",
  change_service_phase: "サービスの段階を変えた",
  change_test_matching: "挙動テストを切り替えた",
  change_test_account: "テスト用アカウントを変えた",
  create_notice: "お知らせを出した",
  end_notice: "お知らせを終えた",
  email_notice: "お知らせをメールで送った",
  change_email: "メールアドレスを変えた（運営のスクリプト）",
  view_shared_accounts: "同じ端末・通信元のアカウントを見た",
  release_referral: "止めた紹介の特典を渡した",
  cancel_referral: "止めた紹介を取り消した",
  view_conversation_flags: "会話の不適切な内容を見た",
  resolve_conversation_flag: "会話の不適切な内容に対応した",
  change_ai_chat: "AIとの会話を切り替えた",
  view_ai_chat_flags: "AIとの会話の確かめる質問を見た",
  resolve_ai_chat_flag: "AIとの会話の確かめる質問に対応した",
} as const;

export type OperatorAction = keyof typeof OPERATOR_ACTION_LABELS;

export type AuditEntry = {
  action: OperatorAction;
  targetType?: string;
  targetId?: string;
  targetUserId?: string | null;
  /** 判断の結果や件数など（本文・画像・メールアドレスは入れない） */
  detail?: { [key: string]: Json };
};

export async function recordOperatorActions(
  admin: SupabaseClient<Database>,
  operatorId: string,
  entries: AuditEntry[],
): Promise<void> {
  if (entries.length === 0) return;
  const { error } = await admin.from("operator_audit_log").insert(
    entries.map((entry) => ({
      operator_id: operatorId,
      action: entry.action,
      target_type: entry.targetType ?? null,
      target_id: entry.targetId ?? null,
      target_user_id: entry.targetUserId ?? null,
      detail: entry.detail ?? {},
    })),
  );
  if (error) {
    console.error("[audit] failed to record", redactError(error));
    Sentry.captureException(error, { tags: { area: "audit" } });
  }
}

export function recordOperatorAction(
  admin: SupabaseClient<Database>,
  operatorId: string,
  entry: AuditEntry,
): Promise<void> {
  return recordOperatorActions(admin, operatorId, [entry]);
}
