import { isBlockedStatus, isInServiceFlow, type ProfileStatus } from "@sakini/shared";
import type { AppSupabase } from "./supabase";

export type SettingsData = {
  /** ログイン中のメールアドレス */
  email: string | null;
  status: ProfileStatus;
  emailNotifications: boolean;
  /** お相手探しのお休みを切り替えられるか（利用中・お休み中だけ。API と同じ条件） */
  canPause: boolean;
  /** 登録の手続きが済み、プロフィールを変えられる段階か（Web の設定の「プロフィール」と同じ条件） */
  inService: boolean;
  /** 利用停止・退会済み（Web では設定を開けず、利用できない旨の画面に移る） */
  blocked: boolean;
  /** あなたのAIの画面を開けるか（質問票を答え終えている。Web の設定と同じ条件） */
  canOpenAgent: boolean;
};

/** 設定の画面に出すものを読む（Web の apps/web/src/app/(app)/settings と同じ）。プロフィールがなければ null */
export async function loadSettings(
  supabase: AppSupabase,
  userId: string,
  email: string | null,
): Promise<SettingsData | null> {
  const { data, error } = await supabase
    .from("profiles")
    .select(
      "status, email_notifications, consented_at, terms_version, prefecture, age_verified_at, questionnaire_completed_at",
    )
    .eq("user_id", userId)
    .maybeSingle();
  if (error) throw error;
  if (!data) return null;
  return {
    email,
    status: data.status,
    emailNotifications: data.email_notifications,
    canPause: data.status === "active" || data.status === "paused",
    inService: isInServiceFlow(data),
    blocked: isBlockedStatus(data.status),
    canOpenAgent: data.questionnaire_completed_at !== null,
  };
}
