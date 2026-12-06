import {
  EMAIL_REGISTRATION_TEXT,
  PATHS,
  TERMS_VERSION,
  parseDuplicateAccount,
  resolveNextPath,
  type AppPath,
  type Database,
  type OnboardingState,
} from "@sakini/shared";
import type { AppSupabase } from "./supabase";

type Profile = Database["public"]["Tables"]["profiles"]["Row"];

/** termsVersion は、同意済みかの判定に使った、いまの規約の版（同意のときに送る。設計判断 175） */
export type LoadedState = OnboardingState & { profileRow: Profile; termsVersion: string };

/**
 * 状態を読むのに使う、ログインした利用者（端末のログインの状態の session.user）。
 * メールアドレスを登録した直後は、ログインの状態を新しくする（refreshSession）まで email が空のまま
 */
export type OnboardingUser = { id: string; email?: string | null };

/**
 * 利用者のオンボーディング状態を読む（Web の apps/web/src/lib/onboarding.ts と同じ読み方）。
 * termsVersion には、サーバーから読んだいまの規約の版を渡す（lib/terms-version の currentTermsVersion）。
 * 渡さなければ、アプリに組み込んだ版で判定する。
 * 同じメールの受信箱の前のアカウント（設計判断 185）も、本人の分だけ DB の関数で確かめる。
 * メールアドレスがあるか（設計判断 211）は、ログインした利用者から読む（LINE・X などのログインでは空）
 */
export async function loadOnboardingState(
  supabase: AppSupabase,
  user: OnboardingUser,
  termsVersion: Promise<string> | string = TERMS_VERSION,
): Promise<LoadedState | null> {
  const userId = user.id;
  const [profileResult, verificationResult, personaResult, duplicateResult, current] =
    await Promise.all([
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
      supabase.rpc("my_duplicate_account"),
      termsVersion,
    ]);

  if (profileResult.error) throw profileResult.error;
  if (verificationResult.error) throw verificationResult.error;
  if (personaResult.error) throw personaResult.error;
  if (duplicateResult.error) throw duplicateResult.error;
  if (!profileResult.data) return null;

  return {
    profileRow: profileResult.data,
    profile: profileResult.data,
    latestAgeVerificationStatus: verificationResult.data?.status ?? null,
    hasActivePersona: personaResult.data !== null,
    duplicateAccount: parseDuplicateAccount(duplicateResult.data),
    hasEmail: Boolean(user.email),
    termsVersion: current,
  };
}

/** アプリに作ってある登録の画面（パスは Web と同じ） */
const APP_SCREENS = [
  PATHS.email,
  PATHS.consent,
  PATHS.area,
  PATHS.age,
  PATHS.profile,
  PATHS.agent,
] as const;

export type RegistrationScreen = (typeof APP_SCREENS)[number];

/** Web のパスに当たる、アプリの登録の画面。アプリにまだない画面は null */
export function appScreenFor(path: string): RegistrationScreen | null {
  return APP_SCREENS.find((screen) => screen === path) ?? null;
}

/**
 * 手続きを終えたあとに移る先（API が返す「次の画面」のパスから決める）。
 * アプリにまだない画面と、ホーム・待機リスト・利用できない状態は、ホーム（"/"）で案内する
 */
export function routeAfterStep(next: string): RegistrationScreen | "/" {
  return appScreenFor(next) ?? "/";
}

/**
 * ホームに出す「次にやること」。登録の手続きはすべてアプリの画面で続ける。
 * continue_on_web は、Web に新しい手続きが増えてアプリにまだないときのためのもの（いまは出ない）
 */
export type NextStep =
  | { kind: "home" }
  | { kind: "unavailable" }
  /** 同じメールの受信箱で、すでに登録されている（前のアカウントでログインしてもらう。設計判断 185） */
  | { kind: "alreadyRegistered" }
  | { kind: "waitlisted" }
  | { kind: "reviewing" }
  /** アプリの画面で続ける */
  | {
      kind: "continue";
      path: AppPath;
      screen: RegistrationScreen;
      title: string;
      description: string;
    }
  | { kind: "continue_on_web"; path: AppPath; title: string; description: string };

const STEPS: Partial<Record<AppPath, { title: string; description: string }>> = {
  // LINE・X など、メールアドレスを受け取れないログインで入った人（設計判断 211）
  [PATHS.email]: {
    title: EMAIL_REGISTRATION_TEXT.title,
    description: "お知らせを受け取るメールアドレスを登録してください。",
  },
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
  if (next === PATHS.alreadyRegistered) return { kind: "alreadyRegistered" };
  if (next === PATHS.waitlist) return { kind: "waitlisted" };
  // 年齢確認の審査待ち（ほかの手続きは済んでいる）
  if (next === PATHS.age && state.latestAgeVerificationStatus === "pending") {
    return { kind: "reviewing" };
  }
  const step = STEPS[next] ?? { title: "登録の続き", description: "登録の続きをお願いします。" };
  const description =
    next === PATHS.age && state.latestAgeVerificationStatus === "rejected"
      ? "提出いただいた書類・自撮りでは確認できませんでした。もう一度提出してください。"
      : step.description;
  const screen = appScreenFor(next);
  return screen
    ? { kind: "continue", path: next, screen, title: step.title, description }
    : { kind: "continue_on_web", path: next, title: step.title, description };
}
