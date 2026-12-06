import {
  TERMS_VERSION,
  cancellableMembership,
  isBlockedStatus,
  isInServiceFlow,
  withdrawalRefundNotice,
  type LocationStatus,
  type MembershipProvider,
  type ProfileStatus,
  type WithdrawalRefundNotice,
} from "@sakini/shared";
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
  /** さがすに出るか（設計判断 122。オフにすると、自分もさがすを使えない） */
  discoverable: boolean;
  /**
   * 毎晩の自動のAIマッチング（設計判断 197。既定はオン）。お休み（新しいことを全部止める）とは別の設定で、
   * オフにしても、さがすで選んだお相手・あなたを選んだお相手との会話と、話している途中の会話は続く
   */
  autoMatching: boolean;
  /** 研究・分析への協力（設計判断 147。既定はオン） */
  researchParticipation: boolean;
  /** AIマッチングしたお相手が、あなたのAIと話せるか（AIとの会話。設計判断 190。既定はオン） */
  aiChatOpen: boolean;
  /**
   * 運営が AIとの会話を使えるようにしているか（public.ai_chat_enabled()）。true のときだけ、切り替えを出す
   * （利用中・お休み中の人だけ読む。読めなかったときは false）
   */
  aiChatEnabled: boolean;
  /** お相手探しのお休みを切り替えられるか（利用中・お休み中だけ。API と同じ条件） */
  canPause: boolean;
  /** 登録の手続きが済み、プロフィールを変えられる段階か（Web の設定の「プロフィール」と同じ条件） */
  inService: boolean;
  /** 利用停止・退会済み（Web では設定を開けず、利用できない旨の画面に移る） */
  blocked: boolean;
  /** あなたのAIの画面を開けるか（質問票を答え終えている。Web の設定と同じ条件） */
  canOpenAgent: boolean;
  /** 位置情報の今の設定（設計判断 118。登録が済んだ人だけ。場所そのものは読めない） */
  location: LocationStatus | null;
  /**
   * 解約できる有料会員の申し込みの手段（退会の手前の画面の「有料会員だけやめる」。設計判断 125）。
   * 有料会員でない人・解約の予約が済んでいる人は null
   */
  membership: MembershipProvider | null;
  /**
   * 退会の確認に出す返金の目安と請求の仕方（設計判断 133）。3・6・12か月のプランの期間の途中の人だけ。
   * それ以外は null
   */
  refund: WithdrawalRefundNotice | null;
};

/**
 * 設定の画面に出すものを読む（Web の apps/web/src/app/(app)/settings と同じ）。プロフィールがなければ null。
 * メールアドレスは、端末に残ったログインの状態ではなく Auth から読み直す（Web で変更を確かめたあとも新しいものを出す）。
 * termsVersion は、サーバーから読んだいまの規約の版（設計判断 175。渡さなければアプリに組み込んだ版）
 */
export async function loadSettings(
  supabase: AppSupabase,
  userId: string,
  termsVersion: Promise<string> | string = TERMS_VERSION,
): Promise<SettingsData | null> {
  const { data: auth, error: authError } = await supabase.auth.getUser();
  if (authError) throw authError;
  const { data, error } = await supabase
    .from("profiles")
    .select(
      "status, email_notifications, push_notifications, discoverable, auto_matching, research_participation, ai_chat_open, consented_at, terms_version, prefecture, age_verified_at, questionnaire_completed_at",
    )
    .eq("user_id", userId)
    .maybeSingle();
  if (error) throw error;
  if (!data) return null;
  const canPause = data.status === "active" || data.status === "paused";
  // 本人に読める列（距離の条件・最後に更新した日時）だけを読む（Web の設定と同じ）
  let location: LocationStatus | null = null;
  if (canPause) {
    const { data: row, error: locationError } = await supabase
      .from("user_locations")
      .select("max_distance_km, updated_at")
      .eq("user_id", userId)
      .maybeSingle();
    if (locationError) throw locationError;
    location = row
      ? { enabled: true, maxDistanceKm: row.max_distance_km, updatedAt: row.updated_at }
      : { enabled: false, maxDistanceKm: null, updatedAt: null };
  }
  // AIとの会話（設計判断 190）：運営が使えるようにしている間だけ、受け付けるかの切り替えを出す
  // （Web の設定と同じ。読めなくても、ほかの設定は出す）
  let aiChatEnabled = false;
  if (canPause) {
    const { data: enabled, error: enabledError } = await supabase.rpc("ai_chat_enabled");
    aiChatEnabled = !enabledError && enabled === true;
  }
  // 有料会員の状態（本人の行だけ読める。Web の設定と同じ）
  const { data: subscription, error: subscriptionError } = await supabase
    .from("subscriptions")
    .select("provider, status, cancel_at_period_end, plan_months, current_period_end")
    .eq("user_id", userId)
    .maybeSingle();
  if (subscriptionError) throw subscriptionError;
  return {
    // LINE・X などのログインでメールアドレスがまだない人は、空の文字列（設計判断 211）
    email: auth.user?.email || null,
    pendingEmail: auth.user?.new_email ?? null,
    status: data.status,
    emailNotifications: data.email_notifications,
    pushNotifications: data.push_notifications,
    discoverable: data.discoverable,
    autoMatching: data.auto_matching,
    researchParticipation: data.research_participation,
    aiChatOpen: data.ai_chat_open,
    aiChatEnabled,
    canPause,
    inService: isInServiceFlow(data, await termsVersion),
    blocked: isBlockedStatus(data.status),
    canOpenAgent: data.questionnaire_completed_at !== null,
    location,
    membership: cancellableMembership(subscription),
    refund: withdrawalRefundNotice(subscription),
  };
}
