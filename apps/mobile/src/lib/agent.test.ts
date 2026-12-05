import { PATHS, TERMS_VERSION } from "@sakini/shared";
import { loadAgentData } from "./agent";
import type { LoadedState } from "./onboarding";
import type { AppSupabase } from "./supabase";

function fakeSupabase(row: Record<string, unknown> | null) {
  const chain = {
    select: () => chain,
    eq: () => chain,
    maybeSingle: async () => ({ data: row, error: null }),
  };
  return { from: () => chain } as unknown as AppSupabase;
}

function state(status: "onboarding" | "active", hasActivePersona: boolean): LoadedState {
  const profile = {
    status,
    consented_at: "2026-11-24T00:00:00Z",
    terms_version: TERMS_VERSION,
    prefecture: "13",
    age_verified_at: "2026-11-24T02:00:00Z",
    questionnaire_completed_at: "2026-11-24T01:00:00Z",
  };
  return {
    profile,
    profileRow: profile,
    latestAgeVerificationStatus: "approved",
    hasActivePersona,
  } as unknown as LoadedState;
}

describe("loadAgentData", () => {
  it("いま使っているあなたのAIを、Web と同じ形に直して読む", async () => {
    const data = await loadAgentData(
      fakeSupabase({
        id: "persona-1",
        version: 3,
        persona_text: "ゆうたさんの代わりに話すAIです。",
        hard_constraints: { gender: "male" },
        style: { tone: "polite" },
        generator_name: "claude",
        generator_version: "1.0.0",
        created_at: "2026-11-24T03:00:00Z",
      }),
      "u1",
      state("active", true),
    );
    expect(data).toEqual({
      persona: {
        id: "persona-1",
        version: 3,
        personaText: "ゆうたさんの代わりに話すAIです。",
        hardConstraints: { gender: "male" },
        style: { tone: "polite" },
        generator: { name: "claude", version: "1.0.0" },
        createdAt: "2026-11-24T03:00:00Z",
      },
      onboarding: false,
      next: PATHS.home,
      ageVerified: true,
      avatarSeed: "u1",
    });
  });

  it("まだ作っていなければ null。登録の途中なら手順を出し、次はあなたのAI", async () => {
    const data = await loadAgentData(fakeSupabase(null), "u1", state("onboarding", false));
    expect(data).toEqual({
      persona: null,
      onboarding: true,
      next: PATHS.agent,
      ageVerified: true,
      avatarSeed: "u1",
    });
  });
});
