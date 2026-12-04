import {
  AI_CHAT_TALKERS_TEXT,
  LIKENESS_REVIEW,
  greetingFor,
  proposalView,
  shouldSuggestQuestionnaireReview,
  toServicePhase,
  type Database,
  type ServicePhase,
} from "@sakini/shared";
import { describeNextStep, loadOnboardingState, type NextStep } from "./onboarding";
import type { AppSupabase } from "./supabase";

type Functions = Database["public"]["Functions"];
export type ProposalRow = Functions["list_my_proposals"]["Returns"][number];
export type MatchRow = Functions["list_my_matches"]["Returns"][number];

export type HomeSummary = {
  /** あなたの返事を待っている AIマッチング */
  awaitingYou: number;
  /** まだメッセージのない本マッチング */
  newMatches: number;
  /** メッセージのやり取りがある本マッチング */
  talks: number;
  /** 読んでいないメッセージの数 */
  unread: number;
};

/** Web のホーム（apps/web/src/app/(app)/home/page.tsx）と同じ数え方 */
export function summarizeHome(
  proposals: ProposalRow[],
  matches: MatchRow[],
  now: Date = new Date(),
): HomeSummary {
  const awaitingYou = proposals.filter(
    (p) =>
      proposalView(
        {
          status: p.status,
          expiresAt: p.expires_at,
          matchId: p.match_id,
          matchStatus: p.match_status,
        },
        now,
      ) === "awaiting_you",
  ).length;
  return {
    awaitingYou,
    newMatches: matches.filter((m) => m.status === "active" && !m.last_message_at).length,
    talks: matches.filter((m) => m.last_message_at).length,
    unread: matches.reduce((sum, m) => sum + (m.unread_count ?? 0), 0),
  };
}

export type HomeData = {
  greeting: string;
  /** 表示名（質問票で登録する。まだなら null） */
  name: string | null;
  step: NextStep;
  phase: ServicePhase;
  paused: boolean;
  /** 登録が済んでいるときだけ */
  summary: HomeSummary | null;
  /** 本人らしさの評価が低いので、質問票の見直しを勧める（設計判断 92。Web のホームと同じ判定） */
  suggestReview: boolean;
  /**
   * 返事待ちの上限（設計判断 124）。返事をしていないAIマッチングがこの数に達すると、毎晩のAIの会話を
   * 止めるので、ホームで案内する。登録が済んでいないとき・読めないときは null
   */
  pendingLimit: number | null;
  /**
   * これまでにあなたのAIが話したお相手の人数（設計判断 126。Web のホームと同じ my_conversation_count）。
   * 登録が済んでいないとき・読めないときは null
   */
  conversations: number | null;
  /**
   * この1週間で、あなたのAIと話した人の数（設計判断 193。Web のホームと同じ my_ai_chat_talker_count）。
   * 登録が済んでいないとき・読めないときは null。画面には1人以上のときだけ出す
   */
  aiChatTalkers: number | null;
};

/**
 * ホームに出すものを読む。プロフィールがない（作られる前）ときは null。
 * termsVersion は、サーバーから読んだいまの規約の版（設計判断 175。渡さなければアプリに組み込んだ版）
 */
export async function loadHome(
  supabase: AppSupabase,
  userId: string,
  { termsVersion, now = new Date() }: { termsVersion?: Promise<string>; now?: Date } = {},
): Promise<HomeData | null> {
  const [state, phaseResult] = await Promise.all([
    loadOnboardingState(supabase, userId, termsVersion),
    supabase.rpc("service_phase"),
  ]);
  if (!state) return null;
  // 読めないときは、Web と同じく「正式公開」として扱う
  const phase = phaseResult.error ? "live" : toServicePhase(phaseResult.data);
  const step = describeNextStep(state);

  const paused = state.profile.status === "paused";

  let summary: HomeSummary | null = null;
  let suggestReview = false;
  let pendingLimit: number | null = null;
  let conversations: number | null = null;
  let aiChatTalkers: number | null = null;
  if (step.kind === "home") {
    const [proposals, matches, likeness, limits, conversationCount, talkerCount] =
      await Promise.all([
        supabase.rpc("list_my_proposals"),
        supabase.rpc("list_my_matches"),
        supabase.rpc("my_recent_likeness_ratings", { p_limit: LIKENESS_REVIEW.recent }),
        supabase
          .from("plan_limits")
          .select("max_pending_proposals")
          .eq("plan", state.profileRow.plan)
          .maybeSingle(),
        supabase.rpc("my_conversation_count"),
        supabase.rpc("my_ai_chat_talker_count", { p_days: AI_CHAT_TALKERS_TEXT.days }),
      ]);
    if (proposals.error) throw proposals.error;
    if (matches.error) throw matches.error;
    summary = summarizeHome(proposals.data ?? [], matches.data ?? [], now);
    // 評価を読めなくても、ホームは出す（案内を出さないだけ）
    suggestReview =
      phase !== "prelaunch" &&
      !paused &&
      shouldSuggestQuestionnaireReview((likeness.data ?? []).map((r) => r.likeness_rating));
    // 上限を読めなくても、ホームは出す（案内を出さないだけ）
    pendingLimit = limits.data?.max_pending_proposals ?? null;
    // 話した人数を読めなくても、ホームは出す（数を出さないだけ）
    conversations = conversationCount.error ? null : (conversationCount.data ?? 0);
    // AIと話した人の数も、読めなければ出さないだけ
    aiChatTalkers = talkerCount.error ? null : (talkerCount.data ?? 0);
  }

  return {
    greeting: greetingFor(now),
    name: state.profileRow.display_name?.trim() || null,
    step,
    phase,
    paused,
    summary,
    suggestReview,
    pendingLimit,
    conversations,
    aiChatTalkers,
  };
}
