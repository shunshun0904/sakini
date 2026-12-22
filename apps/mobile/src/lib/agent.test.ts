import { PATHS, TERMS_VERSION } from "@sakini/shared";
import { loadAgentData } from "./agent";
import type { LoadedState } from "./onboarding";
import type { AppSupabase } from "./supabase";

function fakeSupabase(
  row: Record<string, unknown> | null,
  daily: unknown[] = [],
  voice: unknown[] = [],
) {
  const chain = {
    select: () => chain,
    eq: () => chain,
    // 今日の1問の答え（questionnaire_answers）
    like: async () => ({ data: daily, error: null }),
    // 「私らしくない」で残した希望（voice_requests）
    order: async () => ({ data: voice, error: null }),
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
      fakeSupabase(
        {
          id: "persona-1",
          version: 3,
          persona_text: "ゆうたさんの代わりに話すAIです。",
          hard_constraints: { gender: "male" },
          style: { tone: "polite" },
          generator_name: "claude",
          generator_version: "1.0.0",
          created_at: "2026-11-24T03:00:00Z",
        },
        [{ question_id: "daily_pet", answer: "cat" }],
        [{ id: "v1", request: "短めに話して" }],
      ),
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
      // 今日の1問のこれまでの答え（設計判断 241）
      daily: [{ id: "daily_pet", label: "犬派？ 猫派？", answer: "猫派" }],
      voiceRequests: [{ id: "v1", request: "短めに話して" }],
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
      daily: [],
      voiceRequests: [],
    });
  });
});
