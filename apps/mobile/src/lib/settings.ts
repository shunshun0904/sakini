import { isBlockedStatus, isInServiceFlow, type ProfileStatus } from "@sakini/shared";
import type { AppSupabase } from "./supabase";

export type SettingsData = {
  /** ログイン中のメールアドレス */
  email: string | null;
  /** 確認を待っている新しいメールアドレス（設計判断 82。Supabase の user.new_email） */
  pendingEmail: string | null;
  status: ProfileStatus;
  emailNotifications: boolean;
  /** アプリのプッシュ通知（設計判断 102。アプリの設定だけで切り替える） */
  pushNotifications: boolean;
  /** お相手探しのお休みを切り替えられるか（利用中・お休み中だけ。API と同じ条件） */
  canPause: boolean;
  /** 登録の手続きが済み、プロフィールを変えられる段階か（Web の設定の「プロフィール」と同じ条件） */
  inService: boolean;
  /** 利用停止・退会済み（Web では設定を開けず、利用できない旨の画面に移る） */
  blocked: boolean;
  /** あなたのAIの画面を開けるか（質問票を答え終えている。Web の設定と同じ条件） */
  canOpenAgent: boolean;
};

/**
 * 設定の画面に出すものを読む（Web の apps/web/src/app/(app)/settings と同じ）。プロフィールがなければ null。
 * メールアドレスは、端末に残ったログインの状態ではなく Auth から読み直す（Web で変更を確かめたあとも新しいものを出す）
 */
export async function loadSettings(
  supabase: AppSupabase,
  userId: string,
): Promise<SettingsData | null> {
  const { data: auth, error: authError } = await supabase.auth.getUser();
  if (authError) throw authError;
  const { data, error } = await supabase
    .from("profiles")
    .select(
      "status, email_notifications, push_notifications, consented_at, terms_version, prefecture, age_verified_at, questionnaire_completed_at",
    )
    .eq("user_id", userId)
    .maybeSingle();
  if (error) throw error;
  if (!data) return null;
  return {
    email: auth.user?.email ?? null,
    pendingEmail: auth.user?.new_email ?? null,
    status: data.status,
    emailNotifications: data.email_notifications,
    pushNotifications: data.push_notifications,
    canPause: data.status === "active" || data.status === "paused",
    inService: isInServiceFlow(data),
    blocked: isBlockedStatus(data.status),
    canOpenAgent: data.questionnaire_completed_at !== null,
  };
}
