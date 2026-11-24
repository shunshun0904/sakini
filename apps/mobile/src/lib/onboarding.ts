import {
  PATHS,
  resolveNextPath,
  type AppPath,
  type Database,
  type OnboardingState,
} from "@sakini/shared";
import type { AppSupabase } from "./supabase";

type Profile = Database["public"]["Tables"]["profiles"]["Row"];

export type LoadedState = OnboardingState & { profileRow: Profile };

/** 利用者のオンボーディング状態を読む（Web の apps/web/src/lib/onboarding.ts と同じ読み方） */
export async function loadOnboardingState(
  supabase: AppSupabase,
  userId: string,
): Promise<LoadedState | null> {
  const [profileResult, verificationResult, personaResult] = await Promise.all([
    supabase.from("profiles").select("*").eq("user_id", userId).maybeSingle(),
    supabase
      .from("age_verifications")
      .select("status")
      .eq("user_id", userId)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle(),
    supabase
      .from("agent_personas")
      .select("id")
      .eq("user_id", userId)
      .eq("is_active", true)
      .limit(1)
      .maybeSingle(),
  ]);

  if (profileResult.error) throw profileResult.error;
  if (verificationResult.error) throw verificationResult.error;
  if (personaResult.error) throw personaResult.error;
  if (!profileResult.data) return null;

  return {
    profileRow: profileResult.data,
    profile: profileResult.data,
    latestAgeVerificationStatus: verificationResult.data?.status ?? null,
    hasActivePersona: personaResult.data !== null,
  };
}

/** ホームに出す「次にやること」。アプリでまだ作っていない手続きは、Web で続けてもらう */
export type NextStep =
  | { kind: "home" }
  | { kind: "unavailable" }
  | { kind: "waitlisted" }
  | { kind: "reviewing" }
  | { kind: "continue_on_web"; path: AppPath; title: string; description: string };

const STEPS: Partial<Record<AppPath, { title: string; description: string }>> = {
  [PATHS.consent]: {
    title: "利用規約への同意",
    description: "利用規約とプライバシーポリシーを確かめて、同意してください。",
  },
  [PATHS.area]: {
    title: "お住まいの都道府県",
    description: "お住まいの都道府県を登録してください。",
  },
  [PATHS.age]: {
    title: "年齢確認",
    description: "本人確認書類と、指定のポーズの自撮りを提出してください。",
  },
  [PATHS.profile]: {
    title: "プロフィール質問票",
    description: "あなたのAIを作るための質問に答えてください。",
  },
  [PATHS.agent]: {
    title: "あなたのAI",
    description: "質問票の答えから作った、あなたのAIの話し方を確かめてください。",
  },
};

export function describeNextStep(state: OnboardingState): NextStep {
  const next = resolveNextPath(state);
  if (next === PATHS.home) return { kind: "home" };
  if (next === PATHS.unavailable) return { kind: "unavailable" };
  if (next === PATHS.waitlist) return { kind: "waitlisted" };
  // 年齢確認の審査待ち（ほかの手続きは済んでいる）
  if (next === PATHS.age && state.latestAgeVerificationStatus === "pending") {
    return { kind: "reviewing" };
  }
  const step = STEPS[next] ?? { title: "登録の続き", description: "登録の続きをお願いします。" };
  if (next === PATHS.age && state.latestAgeVerificationStatus === "rejected") {
    return {
      kind: "continue_on_web",
      path: next,
      title: step.title,
      description: "提出いただいた書類・自撮りでは確認できませんでした。もう一度提出してください。",
    };
  }
  return { kind: "continue_on_web", path: next, ...step };
}
