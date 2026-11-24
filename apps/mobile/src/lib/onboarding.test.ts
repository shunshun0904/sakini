import { PATHS, TERMS_VERSION, type OnboardingState } from "@sakini/shared";
import { describeNextStep } from "./onboarding";

function state(
  overrides: Partial<OnboardingState["profile"]> = {},
  extra: Partial<OnboardingState> = {},
) {
  const base: OnboardingState = {
    profile: {
      status: "active",
      consented_at: "2026-11-01T00:00:00Z",
      terms_version: TERMS_VERSION,
      prefecture: "13",
      age_verified_at: "2026-11-02T00:00:00Z",
      questionnaire_completed_at: "2026-11-02T00:00:00Z",
      ...overrides,
    },
    latestAgeVerificationStatus: "approved",
    hasActivePersona: true,
    ...extra,
  };
  return base;
}

describe("describeNextStep", () => {
  it("登録が済んでいればホーム", () => {
    expect(describeNextStep(state())).toEqual({ kind: "home" });
  });

  it("同意がまだなら、同意を Web で続ける", () => {
    expect(describeNextStep(state({ consented_at: null }))).toMatchObject({
      kind: "continue_on_web",
      path: PATHS.consent,
      title: "利用規約への同意",
    });
  });

  it("年齢確認の審査待ちで、ほかが済んでいれば「審査中」", () => {
    const step = describeNextStep(
      state({ age_verified_at: null }, { latestAgeVerificationStatus: "pending" }),
    );
    expect(step).toEqual({ kind: "reviewing" });
  });

  it("審査待ちでも質問票がまだなら、質問票を先に案内する", () => {
    const step = describeNextStep(
      state(
        { age_verified_at: null, questionnaire_completed_at: null },
        { latestAgeVerificationStatus: "pending" },
      ),
    );
    expect(step).toMatchObject({ kind: "continue_on_web", path: PATHS.profile });
  });

  it("年齢確認が却下されていたら、出し直しを案内する", () => {
    const step = describeNextStep(
      state({ age_verified_at: null }, { latestAgeVerificationStatus: "rejected" }),
    );
    expect(step).toMatchObject({ kind: "continue_on_web", path: PATHS.age });
    if (step.kind === "continue_on_web") expect(step.description).toContain("もう一度提出");
  });

  it("待機リストと、利用できない状態", () => {
    expect(describeNextStep(state({ status: "waitlisted" }))).toEqual({ kind: "waitlisted" });
    expect(describeNextStep(state({ status: "banned" }))).toEqual({ kind: "unavailable" });
  });
});
