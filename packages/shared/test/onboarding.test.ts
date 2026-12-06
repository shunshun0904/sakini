import { describe, expect, it } from "vitest";
import {
  PATHS,
  TERMS_VERSION,
  canAccess,
  hasCurrentConsent,
  isConsentRenewal,
  isInServiceFlow,
  isTermsVersionCurrent,
  parseDuplicateAccount,
  resolveNextPath,
  type OnboardingState,
} from "../src";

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

describe("規約の版（設計判断 175）", () => {
  /** 前の版に同意した人 */
  const outdated = { consented_at: "2026-01-01T00:00:00Z", terms_version: "2026-01-01" };

  it("同意した版が、いまの版と同じか新しければ同意済み。古い版・形の違う値は同意し直す", () => {
    expect(isTermsVersionCurrent("2026-11-30", "2026-11-30")).toBe(true);
    // Web とアプリ（または入れ替え中の新旧の Web）で版がずれても、新しい版に同意した人には出し直さない
    expect(isTermsVersionCurrent("2026-12-10", "2026-11-30")).toBe(true);
    expect(isTermsVersionCurrent("2026-11-29", "2026-11-30")).toBe(false);
    expect(isTermsVersionCurrent(null, "2026-11-30")).toBe(false);
    expect(isTermsVersionCurrent("old", "2026-11-30")).toBe(false);
    expect(isTermsVersionCurrent("2026-11-30x", "2026-11-30")).toBe(false);
  });

  it("いまの規約に同意済みなら、同意の画面は開けない（戻る操作・直接開いたときに出さない）", () => {
    expect(canAccess(PATHS.consent, state())).toBe(true);
    expect(canAccess(PATHS.consent, state(outdated))).toBe(true);
    expect(canAccess(PATHS.consent, state(consented))).toBe(false);
    const registered = {
      ...consented,
      status: "active" as const,
      prefecture: "13",
      age_verified_at: "2026-11-24T00:00:00Z",
      questionnaire_completed_at: "2026-11-23T00:00:00Z",
    };
    expect(
      canAccess(
        PATHS.consent,
        state(registered, { latestAgeVerificationStatus: "approved", hasActivePersona: true }),
      ),
    ).toBe(false);
  });

  it("サーバーから読んだ版（state.termsVersion）があれば、それで判定する", () => {
    const agreed = { consented_at: "2026-11-23T00:00:00Z", terms_version: "2026-11-30" };
    // サーバーで改定されていたら、同意し直す
    expect(resolveNextPath(state(agreed, { termsVersion: "2026-12-10" }))).toBe(PATHS.consent);
    expect(canAccess(PATHS.consent, state(agreed, { termsVersion: "2026-12-10" }))).toBe(true);
    expect(canAccess(PATHS.area, state(agreed, { termsVersion: "2026-12-10" }))).toBe(false);
    // アプリに組み込んだ版のほうが新しくても、サーバーの版に同意済みなら先へ進む
    expect(resolveNextPath(state(agreed, { termsVersion: "2026-11-30" }))).toBe(PATHS.area);
    expect(canAccess(PATHS.consent, state(agreed, { termsVersion: "2026-11-30" }))).toBe(false);
  });

  it("同意済みか・手続きを進められるかは、渡した版で判定する（渡さなければ TERMS_VERSION）", () => {
    const inService = { ...consented, prefecture: "13" };
    expect(hasCurrentConsent(state(consented).profile)).toBe(true);
    expect(hasCurrentConsent(state(consented).profile, "2099-01-01")).toBe(false);
    expect(isInServiceFlow(state(inService).profile)).toBe(true);
    expect(isInServiceFlow(state(inService).profile, "2099-01-01")).toBe(false);
  });

  it("改定の案内（「規約が改定されました」）は、前の版に同意した人だけ", () => {
    expect(isConsentRenewal(state().profile)).toBe(false);
    expect(isConsentRenewal(state(outdated).profile)).toBe(true);
    expect(isConsentRenewal(state(consented).profile)).toBe(false);
    expect(isConsentRenewal(state(consented).profile, "2099-01-01")).toBe(true);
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

  it("知り合いを避ける（設計判断 207）は、使い始める前（登録の途中・待機リスト・審査待ち）から開ける", () => {
    expect(canAccess(PATHS.acquaintances, state({}))).toBe(true);
    expect(
      canAccess(
        PATHS.acquaintances,
        state({ ...consented, prefecture: "27", status: "waitlisted" }),
      ),
    ).toBe(true);
    expect(
      canAccess(
        PATHS.acquaintances,
        state(
          { ...consented, prefecture: "13", questionnaire_completed_at: "2026-11-23T00:00:00Z" },
          { latestAgeVerificationStatus: "pending", hasActivePersona: true },
        ),
      ),
    ).toBe(true);
    // 利用停止と退会の人は「ご利用いただけません」の画面だけ
    expect(canAccess(PATHS.acquaintances, state({ ...consented, status: "banned" }))).toBe(false);
    expect(canAccess(PATHS.acquaintances, state({ status: "deleted" }))).toBe(false);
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

describe("同じメールの受信箱で、すでに登録されている人（設計判断 185）", () => {
  /** 登録をすべて終えた人 */
  const done = state(
    {
      ...consented,
      prefecture: "13",
      questionnaire_completed_at: "2026-11-23T00:00:00Z",
      age_verified_at: "2026-11-24T00:00:00Z",
      status: "active",
    },
    { latestAgeVerificationStatus: "approved", hasActivePersona: true },
  );

  it("前のアカウントがあれば、手続きのどこにいても「すでに登録されています」の画面だけ", () => {
    const fresh = state({}, { duplicateAccount: "registered" });
    expect(resolveNextPath(fresh)).toBe(PATHS.alreadyRegistered);
    expect(canAccess(PATHS.alreadyRegistered, fresh)).toBe(true);
    expect(canAccess(PATHS.consent, fresh)).toBe(false);
    expect(canAccess(PATHS.settings, fresh)).toBe(false);
    expect(canAccess(PATHS.acquaintances, fresh)).toBe(false);

    const duplicate = { ...done, duplicateAccount: "registered" as const };
    expect(resolveNextPath(duplicate)).toBe(PATHS.alreadyRegistered);
    expect(canAccess(PATHS.home, duplicate)).toBe(false);
  });

  it("前のアカウントが利用停止なら「ご利用いただけません」", () => {
    const s = state({}, { duplicateAccount: "unavailable" });
    expect(resolveNextPath(s)).toBe(PATHS.unavailable);
    expect(canAccess(PATHS.unavailable, s)).toBe(true);
    expect(canAccess(PATHS.alreadyRegistered, s)).toBe(false);
  });

  it("本人が利用停止なら、前のアカウントより利用停止の画面を先に出す", () => {
    const s = state({ status: "banned" }, { duplicateAccount: "registered" });
    expect(resolveNextPath(s)).toBe(PATHS.unavailable);
  });

  it("前のアカウントがなければ、案内の画面は開かない", () => {
    expect(canAccess(PATHS.alreadyRegistered, done)).toBe(false);
    expect(canAccess(PATHS.alreadyRegistered, { ...done, duplicateAccount: null })).toBe(false);
    expect(resolveNextPath({ ...done, duplicateAccount: null })).toBe(PATHS.home);
  });

  it("DB の戻り値は、知っている値だけ読む", () => {
    expect(parseDuplicateAccount("registered")).toBe("registered");
    expect(parseDuplicateAccount("unavailable")).toBe("unavailable");
    expect(parseDuplicateAccount(null)).toBeNull();
    expect(parseDuplicateAccount("other")).toBeNull();
  });
});

describe("メールアドレスのない人（LINE・X などのログイン。設計判断 211）", () => {
  /** 登録をすべて終えた人 */
  const done = state(
    {
      ...consented,
      prefecture: "13",
      questionnaire_completed_at: "2026-11-23T00:00:00Z",
      age_verified_at: "2026-11-24T00:00:00Z",
      status: "active",
    },
    { latestAgeVerificationStatus: "approved", hasActivePersona: true },
  );

  it("メールアドレスを登録するまで、同意の画面より先にメールアドレスの登録の画面", () => {
    const fresh = state({}, { hasEmail: false });
    expect(resolveNextPath(fresh)).toBe(PATHS.email);
    expect(canAccess(PATHS.email, fresh)).toBe(true);
    expect(canAccess(PATHS.consent, fresh)).toBe(false);
    expect(canAccess(PATHS.area, fresh)).toBe(false);

    // 手続きが進んでいても（ほかのログインで入った人など）、登録の画面だけ
    const progressed = { ...done, hasEmail: false };
    expect(resolveNextPath(progressed)).toBe(PATHS.email);
    expect(canAccess(PATHS.home, progressed)).toBe(false);
    expect(canAccess(PATHS.proposals, progressed)).toBe(false);
  });

  it("設定（ログアウト・退会）と、その下の画面は開ける", () => {
    const fresh = state({}, { hasEmail: false });
    expect(canAccess(PATHS.settings, fresh)).toBe(true);
    expect(canAccess(PATHS.blocks, fresh)).toBe(true);
    expect(canAccess(PATHS.acquaintances, fresh)).toBe(true);
  });

  it("メールアドレスがある人（入れないときも）は、登録の画面を開かず、いつもの順に進む", () => {
    expect(canAccess(PATHS.email, done)).toBe(false);
    expect(canAccess(PATHS.email, { ...done, hasEmail: true })).toBe(false);
    expect(resolveNextPath({ ...done, hasEmail: true })).toBe(PATHS.home);
    expect(resolveNextPath(state({}, { hasEmail: true }))).toBe(PATHS.consent);
  });

  it("利用停止・同じ受信箱の前のアカウントの案内は、登録の画面より先", () => {
    expect(resolveNextPath(state({ status: "banned" }, { hasEmail: false }))).toBe(
      PATHS.unavailable,
    );
    const duplicate = state({}, { hasEmail: false, duplicateAccount: "registered" });
    expect(resolveNextPath(duplicate)).toBe(PATHS.alreadyRegistered);
    expect(canAccess(PATHS.email, duplicate)).toBe(false);
  });
});
