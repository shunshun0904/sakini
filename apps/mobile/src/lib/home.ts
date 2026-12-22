import {
  AI_CHAT_TALKERS_TEXT,
  LIKENESS_REVIEW,
  agentWord,
  dailyQuestion,
  greetingFor,
  proposalView,
  shouldSuggestQuestionnaireReview,
  toServicePhase,
  toTalkStatus,
  widenActions,
  type DailyQuestionState,
  type Database,
  type ServicePhase,
  type WidenAction,
} from "@sakini/shared";
import { myAvatar, type MyAvatar } from "./agent";
import {
  describeNextStep,
  loadOnboardingState,
  type NextStep,
  type OnboardingUser,
} from "./onboarding";
import type { AppSupabase } from "./supabase";

type Functions = Database["public"]["Functions"];
export type ProposalRow = Functions["list_my_proposals"]["Returns"][number];
export type MatchRow = Functions["list_my_matches"]["Returns"][number];

export type HomeSummary = {
  /** あなたの返事を待っている AIマッチング（AI どうしが話している途中も含む） */
  awaitingYou: number;
  /** 返事を待っているお相手のうち、AI どうしが話している途中の人がいるか（見出しに使う。設計判断 197） */
  talking: boolean;
  /** いいねして、お相手の返事を待っている人（会話の途中も含む。設計判断 244） */
  liked: number;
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
  // 会話の途中は、期限の見込みを過ぎていても期限切れにしない（設計判断 197）
  const viewed = proposals.map((p) => {
    const talk = toTalkStatus(p.talk_status);
    const view = proposalView(
      {
        status: p.status,
        expiresAt: p.expires_at,
        matchId: p.match_id,
        matchStatus: p.match_status,
        talking: talk === "talking",
      },
      now,
    );
    return { talk, view };
  });
  const awaiting = viewed.filter((p) => p.view === "awaiting_you").map((p) => p.talk);
  return {
    awaitingYou: awaiting.length,
    talking: awaiting.includes("talking"),
    liked: viewed.filter((p) => p.view === "awaiting_partner").length,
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
  /**
   * 毎晩の自動のAIマッチングを使っているか（設計判断 197）。止めていれば、ホームで案内する
   * （さがすで選んだお相手・あなたを選んだお相手との会話と、話している途中の会話は続く）
   */
  autoMatching: boolean;
  /** 登録が済んでいるときだけ */
  summary: HomeSummary | null;
  /** 本人らしさの評価が低いので、質問票の見直しを勧める（設計判断 92。Web のホームと同じ判定） */
  suggestReview: boolean;
  /**
   * 返事待ちの上限（設計判断 124）。返事をしていないAIマッチングがこの数に達すると、毎晩の自動の
   * AIマッチングを止めるので、ホームで案内する。登録が済んでいないとき・読めないときは null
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
  /**
   * あなたのAIのアバター（見出しの横に出し、押すと、あなたのAIの画面へ。本人にだけ見せる。Web のホームと同じ。
   * 設計判断 201）。seed は本人の利用者 ID（色と形）、style はあなたのAIの話し方（表情）。
   * 登録が済んでいないとき・まだ作っていないとき・読めないときは null
   */
  avatar: MyAvatar | null;
  /**
   * お相手を待つ日（返事を待っているお相手がいない日）に出す、あなたのAIのひとことと今日の1問
   * （設計判断 241。Web のホームと同じ）。お休み中・読めないときは null
   */
  waiting: { word: string | null; question: DailyQuestionState } | null;
  /**
   * 条件に合う方と全員組み終えた人への案内（設計判断 245。Web のホームと同じ）。中身は、本人がゆるめられる
   * 条件の設問への行き先。当てはまらないとき・読めないときは null
   */
  noCandidates: WidenAction[] | null;
};

/**
 * ホームに出すものを読む。プロフィールがない（作られる前）ときは null。
 * termsVersion は、サーバーから読んだいまの規約の版（設計判断 175。渡さなければアプリに組み込んだ版）
 */
export async function loadHome(
  supabase: AppSupabase,
  user: OnboardingUser,
  { termsVersion, now = new Date() }: { termsVersion?: Promise<string>; now?: Date } = {},
): Promise<HomeData | null> {
  const userId = user.id;
  const [state, phaseResult] = await Promise.all([
    loadOnboardingState(supabase, user, termsVersion),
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
  let avatar: MyAvatar | null = null;
  let waiting: HomeData["waiting"] = null;
  let noCandidates: HomeData["noCandidates"] = null;
  if (step.kind === "home") {
    const [
      proposals,
      matches,
      likeness,
      limits,
      conversationCount,
      talkerCount,
      persona,
      answers,
      exhausted,
    ] = await Promise.all([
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
      // あなたのAIの話し方（見出しの横のアバターの表情に使う。Web のホームと同じ。設計判断 201）
      supabase
        .from("agent_personas")
        .select("style")
        .eq("user_id", userId)
        .eq("is_active", true)
        .maybeSingle(),
      // 待つ日の「今日の1問」と「ひとこと」に使う、本人の回答（設計判断 241）
      supabase
        .from("questionnaire_answers")
        .select("question_id, answer, updated_at")
        .eq("user_id", userId),
      // 条件に合う方と全員組み終えたか（設計判断 245）
      supabase.rpc("my_candidates_exhausted"),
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
    // アバターも、読めなければ出さないだけ
    avatar = myAvatar(userId, persona.error ? null : persona.data?.style);
    if (
      summary.awaitingYou === 0 &&
      phase !== "prelaunch" &&
      !paused &&
      state.profileRow.auto_matching !== false &&
      exhausted.data === true
    ) {
      noCandidates = widenActions(answers.data ?? []);
    }
    // 待つ日だけ。回答を読めなければ出さないだけ。お休み中は、毎晩の反映が止まっているので出さない
    if (summary.awaitingYou === 0 && !paused && !answers.error) {
      const rows = answers.data ?? [];
      const prelaunch = phase === "prelaunch";
      waiting = {
        word: avatar
          ? agentWord({
              seed: userId,
              style: avatar.style,
              rows,
              prelaunch,
              matchingTonight:
                !prelaunch && state.profileRow.auto_matching !== false && noCandidates === null,
              conversations,
              now,
            })
          : null,
        question: dailyQuestion(rows, userId, now),
      };
    }
  }

  return {
    greeting: greetingFor(now),
    name: state.profileRow.display_name?.trim() || null,
    step,
    phase,
    paused,
    // 読めないとき（列を足す前のサーバーなど）は、既定のオンとして扱う
    autoMatching: state.profileRow.auto_matching !== false,
    summary,
    suggestReview,
    pendingLimit,
    conversations,
    aiChatTalkers,
    avatar,
    waiting,
    noCandidates,
  };
}
