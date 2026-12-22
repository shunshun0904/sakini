import {
  dailyAnswers,
  resolveNextPath,
  type AppPath,
  type DailyAnswer,
  type Persona,
  type VoiceRequestItem,
} from "@sakini/shared";
import type { LoadedState } from "./onboarding";
import type { AppSupabase } from "./supabase";

/** あなたのAIの画面（Web の /onboarding/agent と同じ中身） */
export type AgentData = {
  /** いま使っているあなたのAI。まだ作っていなければ null */
  persona: Persona | null;
  /** 登録の手続きの途中か（手順の表示を出す） */
  onboarding: boolean;
  /** 「このAIではじめる」で進む画面 */
  next: AppPath;
  /** 年齢確認が済んでいるか（まだなら、次は年齢確認だと伝える。設計判断 135） */
  ageVerified: boolean;
  /** アバターの色と形を決める値（本人の利用者 ID。本人にだけ見せる。設計判断 201） */
  avatarSeed: string;
  /** 今日の1問のこれまでの答え（設計判断 241。読めなければ空） */
  daily: DailyAnswer[];
  /** 「私らしくない」で残した希望（新しい順。設計判断 251。読めなければ空） */
  voiceRequests: VoiceRequestItem[];
};

/**
 * 本人の画面（ホーム・提案の画面）に出す、あなたのAIのアバター（設計判断 201）。
 * seed は本人の利用者 ID（色と形）、style はあなたのAIの話し方（表情）。本人にだけ見せる
 */
export type MyAvatar = { seed: string; style: Readonly<Record<string, unknown>> };

/** 読んだ話し方から、アバターを作る。まだ作っていない・読めない（形が違う）ときは null（アバターを出さない） */
export function myAvatar(userId: string, style: unknown): MyAvatar | null {
  return typeof style === "object" && style !== null && !Array.isArray(style)
    ? { seed: userId, style: style as Record<string, unknown> }
    : null;
}

export async function loadAgentData(
  supabase: AppSupabase,
  userId: string,
  state: LoadedState,
): Promise<AgentData> {
  const [{ data: row, error }, answers, voice] = await Promise.all([
    supabase
      .from("agent_personas")
      .select("*")
      .eq("user_id", userId)
      .eq("is_active", true)
      .maybeSingle(),
    supabase
      .from("questionnaire_answers")
      .select("question_id, answer")
      .eq("user_id", userId)
      .like("question_id", "daily\\_%"),
    supabase
      .from("voice_requests")
      .select("id, request")
      .eq("user_id", userId)
      .order("created_at", { ascending: false }),
  ]);
  if (error) throw error;
  return {
    persona: row
      ? {
          id: row.id,
          version: row.version,
          personaText: row.persona_text,
          hardConstraints: (row.hard_constraints ?? {}) as Record<string, unknown>,
          style: (row.style ?? {}) as Record<string, unknown>,
          generator: { name: row.generator_name, version: row.generator_version },
          createdAt: row.created_at,
        }
      : null,
    onboarding: state.profile.status === "onboarding",
    next: resolveNextPath(state),
    ageVerified: state.profile.age_verified_at !== null,
    avatarSeed: userId,
    daily: dailyAnswers(answers.data ?? []),
    voiceRequests: voice.data ?? [],
  };
}
