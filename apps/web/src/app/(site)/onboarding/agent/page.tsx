import type { Metadata } from "next";
import { AGENT_ACTION_TEXT, PATHS, dailyAnswers, type Persona } from "@sakini/shared";
import { DailyAnswerList } from "@/components/daily-question";
import { OnboardingSteps } from "@/components/onboarding-steps";
import { PageTitle } from "@/components/ui/card";
import { VoiceRequestList } from "@/components/voice-request";
import { requirePageAccess } from "@/lib/onboarding";
import { AgentPanel } from "./agent-panel";

export const metadata: Metadata = { title: "あなたのAI" };

export default async function AgentPage() {
  const { supabase, user, state } = await requirePageAccess(PATHS.agent);

  const [{ data: row, error }, dailyResult, voiceResult] = await Promise.all([
    supabase
      .from("agent_personas")
      .select("*")
      .eq("user_id", user.id)
      .eq("is_active", true)
      .maybeSingle(),
    // 今日の1問の答え（設計判断 241。読めなくても、この画面は出す）
    supabase
      .from("questionnaire_answers")
      .select("question_id, answer")
      .eq("user_id", user.id)
      .like("question_id", "daily\\_%"),
    // 「私らしくない」で残した希望（設計判断 251。読めなくても、この画面は出す）
    supabase
      .from("voice_requests")
      .select("id, request")
      .eq("user_id", user.id)
      .order("created_at", { ascending: false }),
  ]);
  if (error) throw error;

  const persona: Persona | null = row
    ? {
        id: row.id,
        version: row.version,
        personaText: row.persona_text,
        hardConstraints: (row.hard_constraints ?? {}) as Record<string, unknown>,
        style: (row.style ?? {}) as Record<string, unknown>,
        generator: { name: row.generator_name, version: row.generator_version },
        createdAt: row.created_at,
      }
    : null;

  const onboarding = state.profile.status === "onboarding";

  return (
    <div>
      {onboarding ? <OnboardingSteps current="agent" /> : null}
      <PageTitle title="あなたのAI" lead={AGENT_ACTION_TEXT.lead} />
      <AgentPanel
        initialPersona={persona}
        avatarSeed={user.id}
        nickname={state.profileRow.display_name}
        ageVerified={state.profile.age_verified_at !== null}
      />
      <VoiceRequestList items={voiceResult.data ?? []} />
      <DailyAnswerList answers={dailyAnswers(dailyResult.data ?? [])} />
    </div>
  );
}
