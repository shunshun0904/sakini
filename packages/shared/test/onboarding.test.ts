import { describe, expect, it } from "vitest";
import { PATHS, TERMS_VERSION, canAccess, resolveNextPath, type OnboardingState } from "../src";

function state(
  overrides: Partial<OnboardingState["profile"]> = {},
  rest: Partial<OnboardingState> = {},
): OnboardingState {
  return {
    profile: {
      status: "onboarding",
      consented_at: null,
      terms_version: null,
      prefecture: null,
      age_verified_at: null,
      questionnaire_completed_at: null,
      ...overrides,
    },
    latestAgeVerificationStatus: null,
    hasActivePersona: false,
    ...rest,
  };
}

const consented = { consented_at: "2026-11-23T00:00:00Z", terms_version: TERMS_VERSION };

describe("resolveNextPath", () => {
  it("登録直後は同意画面", () => {
    expect(resolveNextPath(state())).toBe(PATHS.consent);
  });

  it("規約が改定されたら同意をやり直す", () => {
    expect(
      resolveNextPath(state({ consented_at: "2026-01-01T00:00:00Z", terms_version: "old" })),
    ).toBe(PATHS.consent);
  });

  it("同意後は居住地、エリア外は待機リスト", () => {
    expect(resolveNextPath(state(consented))).toBe(PATHS.area);
    expect(resolveNextPath(state({ ...consented, prefecture: "27", status: "waitlisted" }))).toBe(
      PATHS.waitlist,
    );
  });

  it("エリア内は質問票 → あなたのAI → 年齢確認の申請 → 審査待ち → ホーム（設計判断 135）", () => {
    const inArea = { ...consented, prefecture: "13" };
    expect(resolveNextPath(state(inArea))).toBe(PATHS.profile);
    const answered = { ...inArea, questionnaire_completed_at: "2026-11-23T00:00:00Z" };
    expect(resolveNextPath(state(answered))).toBe(PATHS.agent);
    // あなたのAIができたら、年齢確認の申請へ
    expect(resolveNextPath(state(answered, { hasActivePersona: true }))).toBe(PATHS.age);
    const done = { ...answered, status: "active" as const };
    expect(
      resolveNextPath(
        state(done, { latestAgeVerificationStatus: "pending", hasActivePersona: true }),
      ),
    ).toBe(PATHS.age);
    expect(
      resolveNextPath(
        state(
          { ...done, age_verified_at: "2026-11-24T00:00:00Z" },
          { latestAgeVerificationStatus: "approved", hasActivePersona: true },
        ),
      ),
    ).toBe(PATHS.home);
  });

  it("先に年齢確認を出した人は、審査を待つ間に質問票とあなたのAIへ進む", () => {
    const inArea = { ...consented, prefecture: "13" };
    expect(resolveNextPath(state(inArea, { latestAgeVerificationStatus: "pending" }))).toBe(
      PATHS.profile,
    );
    expect(
      resolveNextPath(
        state(
          { ...inArea, questionnaire_completed_at: "2026-11-23T00:00:00Z" },
          { latestAgeVerificationStatus: "pending" },
        ),
      ),
    ).toBe(PATHS.agent);
    // 年齢確認の画面は、質問票の前でも開ける（申請はいつ出してもよい）
    expect(canAccess(PATHS.age, state(inArea))).toBe(true);
  });

  it("却下されたら再申請へ戻る", () => {
    expect(
      resolveNextPath(
        state(
          { ...consented, prefecture: "13", questionnaire_completed_at: "2026-11-23T00:00:00Z" },
          { latestAgeVerificationStatus: "rejected", hasActivePersona: true },
        ),
      ),
    ).toBe(PATHS.age);
  });

  it("利用停止・退会済みは利用不可の画面", () => {
    expect(resolveNextPath(state({ ...consented, status: "banned" }))).toBe(PATHS.unavailable);
    expect(resolveNextPath(state({ status: "deleted" }))).toBe(PATHS.unavailable);
  });
});

describe("canAccess", () => {
  it("ホームは年齢確認済みでないと入れない", () => {
    const s = state(
      {
        ...consented,
        prefecture: "13",
        questionnaire_completed_at: "2026-11-23T00:00:00Z",
        status: "active",
      },
      { latestAgeVerificationStatus: "pending", hasActivePersona: true },
    );
    expect(canAccess(PATHS.home, s)).toBe(false);
    expect(
      canAccess(PATHS.home, {
        ...s,
        profile: { ...s.profile, age_verified_at: "2026-11-24T00:00:00Z" },
      }),
    ).toBe(true);
  });

  it("さがす（設計判断 122）は、ホームと同じく年齢確認まで済んだ人だけ", () => {
    const s = state(
      {
        ...consented,
        prefecture: "13",
        questionnaire_completed_at: "2026-11-23T00:00:00Z",
        status: "active",
      },
      { latestAgeVerificationStatus: "pending", hasActivePersona: true },
    );
    expect(canAccess(PATHS.discover, s)).toBe(false);
    expect(
      canAccess(PATHS.discover, {
        ...s,
        profile: { ...s.profile, age_verified_at: "2026-11-24T00:00:00Z" },
      }),
    ).toBe(true);
  });

  it("待機リストの人は年齢確認と質問票に入れない", () => {
    const s = state({ ...consented, prefecture: "27", status: "waitlisted" });
    expect(canAccess(PATHS.age, s)).toBe(false);
    expect(canAccess(PATHS.profile, s)).toBe(false);
    expect(canAccess(PATHS.waitlist, s)).toBe(true);
  });
});

describe("本人確認のやり直し（設計判断 83）", () => {
  const verified = {
    ...consented,
    prefecture: "13",
    status: "active" as const,
    age_verified_at: "2026-11-01T00:00:00Z",
    questionnaire_completed_at: "2026-11-01T00:00:00Z",
  };
  const ready = { hasActivePersona: true, latestAgeVerificationStatus: "approved" as const };

  it("頼まれたら、承認済みでも年齢確認の画面へ。ホーム・提案・メッセージは開けない", () => {
    const requested = state(
      { ...verified, reverification_requested_at: "2026-11-25T00:00:00Z" },
      ready,
    );
    expect(resolveNextPath(requested)).toBe(PATHS.age);
    expect(canAccess(PATHS.home, requested)).toBe(false);
    expect(canAccess(PATHS.messages, requested)).toBe(false);
    expect(canAccess(PATHS.proposals, requested)).toBe(false);
    expect(canAccess(PATHS.discover, requested)).toBe(false);
    expect(canAccess(PATHS.age, requested)).toBe(true);
    expect(canAccess(PATHS.settings, requested)).toBe(true);
    // あなたのAIを作り直している最中でも、やり直しの申請が先
    expect(
      resolveNextPath(
        state(
          { ...verified, reverification_requested_at: "2026-11-25T00:00:00Z" },
          { ...ready, hasActivePersona: false },
        ),
      ),
    ).toBe(PATHS.age);
  });

  it("出し直して審査を待つ間も年齢確認の画面。承認されて依頼が消えればホームへ", () => {
    const waiting = state(
      { ...verified, reverification_requested_at: "2026-11-25T00:00:00Z" },
      { ...ready, latestAgeVerificationStatus: "pending" },
    );
    expect(resolveNextPath(waiting)).toBe(PATHS.age);
    expect(canAccess(PATHS.home, waiting)).toBe(false);
    const done = state({ ...verified, reverification_requested_at: null }, ready);
    expect(resolveNextPath(done)).toBe(PATHS.home);
    expect(canAccess(PATHS.home, done)).toBe(true);
  });

  it("出し直しが却下されたら、また出し直す", () => {
    const rejected = state(
      { ...verified, reverification_requested_at: "2026-11-25T00:00:00Z" },
      { ...ready, latestAgeVerificationStatus: "rejected" },
    );
    expect(resolveNextPath(rejected)).toBe(PATHS.age);
  });
});
