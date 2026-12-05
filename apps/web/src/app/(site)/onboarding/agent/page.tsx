import type { Metadata } from "next";
import { AGENT_ACTION_TEXT, PATHS, type Persona } from "@sakini/shared";
import { OnboardingSteps } from "@/components/onboarding-steps";
import { PageTitle } from "@/components/ui/card";
import { requirePageAccess } from "@/lib/onboarding";
import { AgentPanel } from "./agent-panel";

export const metadata: Metadata = { title: "あなたのAI" };

export default async function AgentPage() {
  const { supabase, user, state } = await requirePageAccess(PATHS.agent);

  const { data: row, error } = await supabase
    .from("agent_personas")
    .select("*")
    .eq("user_id", user.id)
    .eq("is_active", true)
    .maybeSingle();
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
    </div>
  );
}
