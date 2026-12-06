import { PATHS, TERMS_VERSION, type OnboardingState } from "@sakini/shared";
import { appScreenFor, describeNextStep, routeAfterStep } from "./onboarding";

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

  it("同意・居住地・年齢確認は、アプリの画面で続ける", () => {
    expect(describeNextStep(state({ consented_at: null }))).toMatchObject({
      kind: "continue",
      path: PATHS.consent,
      screen: "/onboarding/consent",
      title: "利用規約への同意",
    });
    expect(describeNextStep(state({ prefecture: null }))).toMatchObject({
      kind: "continue",
      screen: "/onboarding/area",
    });
    expect(
      describeNextStep(state({ age_verified_at: null }, { latestAgeVerificationStatus: null })),
    ).toMatchObject({ kind: "continue", screen: "/onboarding/age" });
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
    expect(step).toMatchObject({ kind: "continue", screen: "/onboarding/profile" });
  });

  it("年齢確認が却下されていたら、出し直しを案内する", () => {
    const step = describeNextStep(
      state({ age_verified_at: null }, { latestAgeVerificationStatus: "rejected" }),
    );
    expect(step).toMatchObject({ kind: "continue", screen: "/onboarding/age" });
    if (step.kind === "continue") expect(step.description).toContain("もう一度提出");
  });

  it("待機リストと、利用できない状態", () => {
    expect(describeNextStep(state({ status: "waitlisted" }))).toEqual({ kind: "waitlisted" });
    expect(describeNextStep(state({ status: "banned" }))).toEqual({ kind: "unavailable" });
  });

  it("メールアドレスのない人（LINE・X などのログイン）は、メールアドレスの登録から（設計判断 211）", () => {
    const step = describeNextStep(state({ consented_at: null }, { hasEmail: false }));
    expect(step).toMatchObject({
      kind: "continue",
      path: "/onboarding/email",
      title: "メールアドレスの登録",
    });
    // 登録が済めば、いつもの順番に戻る
    expect(describeNextStep(state({ consented_at: null }, { hasEmail: true }))).toMatchObject({
      path: "/onboarding/consent",
    });
    expect(routeAfterStep(PATHS.email)).toBe("/onboarding/email");
  });

  it("同じメールの受信箱で、すでに登録されている人（設計判断 185）", () => {
    expect(describeNextStep(state({}, { duplicateAccount: "registered" }))).toEqual({
      kind: "alreadyRegistered",
    });
    // 前のアカウントが利用停止なら、利用できない状態と同じ
    expect(describeNextStep(state({}, { duplicateAccount: "unavailable" }))).toEqual({
      kind: "unavailable",
    });
    expect(routeAfterStep(PATHS.alreadyRegistered)).toBe("/");
  });
});

describe("appScreenFor・routeAfterStep", () => {
  it("アプリにある登録の画面は、Web と同じパスで開く", () => {
    expect(appScreenFor(PATHS.email)).toBe("/onboarding/email");
    expect(appScreenFor(PATHS.consent)).toBe("/onboarding/consent");
    expect(appScreenFor(PATHS.area)).toBe("/onboarding/area");
    expect(appScreenFor(PATHS.age)).toBe("/onboarding/age");
  });

  it("質問票とあなたのAIも、アプリの画面で開く", () => {
    expect(appScreenFor(PATHS.profile)).toBe("/onboarding/profile");
    expect(appScreenFor(PATHS.agent)).toBe("/onboarding/agent");
  });

  it("登録の画面でないもの（ホーム・待機リスト・利用できない状態）は、ホームで案内する", () => {
    expect(appScreenFor(PATHS.home)).toBeNull();
    expect(routeAfterStep(PATHS.unavailable)).toBe("/");
    expect(routeAfterStep(PATHS.waitlist)).toBe("/");
    expect(routeAfterStep(PATHS.home)).toBe("/");
    expect(routeAfterStep(PATHS.area)).toBe("/onboarding/area");
  });
});
