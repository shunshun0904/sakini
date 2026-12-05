import { TERMS_VERSION } from "@sakini/shared";
import { loadSettings } from "./settings";
import type { AppSupabase } from "./supabase";

/**
 * Supabase の読み取りの代わり（Auth の利用者と、profiles の1行と、位置情報の設定の1行と、
 * 有料会員（subscriptions）の1行と、運営が AIとの会話を使えるようにしているか（ai_chat_enabled）を返す）
 */
function fakeSupabase(
  profile: unknown,
  error: unknown = null,
  user: { email?: string; new_email?: string } | null = { email: "a@example.com" },
  location: unknown = null,
  subscription: unknown = null,
  aiChatEnabled: { data: unknown; error: unknown } = { data: false, error: null },
) {
  const chainOf = (data: unknown, rowError: unknown) => {
    const chain = {
      select: () => chain,
      eq: () => chain,
      maybeSingle: async () => ({ data, error: rowError }),
    };
    return chain;
  };
  return {
    auth: { getUser: async () => ({ data: { user }, error: null }) },
    rpc: async (name: string) =>
      name === "ai_chat_enabled" ? aiChatEnabled : { data: null, error: new Error(name) },
    from: (table: string) =>
      table === "user_locations"
        ? chainOf(location, null)
        : table === "subscriptions"
          ? chainOf(subscription, null)
          : chainOf(profile, error),
  } as unknown as AppSupabase;
}

const activeProfile = {
  status: "active",
  email_notifications: true,
  push_notifications: false,
  discoverable: true,
  auto_matching: true,
  research_participation: true,
  ai_chat_open: true,
  consented_at: "2026-11-01T00:00:00Z",
  terms_version: TERMS_VERSION,
  prefecture: "13",
  age_verified_at: "2026-11-02T00:00:00Z",
  questionnaire_completed_at: "2026-11-02T00:00:00Z",
};

describe("loadSettings", () => {
  it("利用中の人は、お休みを切り替えられ、プロフィールの変更の案内も出す", async () => {
    const settings = await loadSettings(fakeSupabase(activeProfile), "u1");
    expect(settings).toEqual({
      email: "a@example.com",
      pendingEmail: null,
      status: "active",
      emailNotifications: true,
      pushNotifications: false,
      discoverable: true,
      autoMatching: true,
      researchParticipation: true,
      aiChatOpen: true,
      aiChatEnabled: false,
      canPause: true,
      inService: true,
      blocked: false,
      canOpenAgent: true,
      location: { enabled: false, maxDistanceKm: null, updatedAt: null },
      membership: null,
      refund: null,
    });
  });

  it("毎晩の自動のAIマッチングを止めていれば、そのとおりに返す（設計判断 197）", async () => {
    const settings = await loadSettings(
      fakeSupabase({ ...activeProfile, auto_matching: false }),
      "u1",
    );
    expect(settings).toMatchObject({ autoMatching: false, status: "active" });
  });

  it("運営が AIとの会話を使えるようにしている間だけ、切り替えを出す（読めなければ出さない。設計判断 190）", async () => {
    const withAiChat = (
      profile: Record<string, unknown>,
      aiChatEnabled: { data: unknown; error: unknown },
    ) =>
      loadSettings(
        fakeSupabase(profile, null, { email: "a@example.com" }, null, null, aiChatEnabled),
        "u1",
      );
    expect(
      await withAiChat({ ...activeProfile, ai_chat_open: false }, { data: true, error: null }),
    ).toMatchObject({ aiChatOpen: false, aiChatEnabled: true });
    expect(await withAiChat(activeProfile, { data: null, error: new Error("down") })).toMatchObject(
      { aiChatOpen: true, aiChatEnabled: false },
    );
    // 登録の途中の人には、切り替えを出さない（お相手と話す前の人）
    expect(
      await withAiChat({ ...activeProfile, status: "onboarding" }, { data: true, error: null }),
    ).toMatchObject({ aiChatEnabled: false });
  });

  it("3・6・12か月のプランの期間の途中なら、退会の確認に出す返金の目安を返す（設計判断 133）", async () => {
    const withSubscription = (subscription: unknown) =>
      loadSettings(
        fakeSupabase(activeProfile, null, { email: "a@example.com" }, null, subscription),
        "u1",
      );
    const periodEnd = new Date(Date.now() + 300 * 86_400_000).toISOString();
    const settings = await withSubscription({
      provider: "google_play",
      status: "active",
      cancel_at_period_end: true,
      plan_months: 12,
      current_period_end: periodEnd,
    });
    // 解約の予約が済んでいても、今の期間の途中で退会すれば返金の対象なので出す
    expect(settings?.membership).toBeNull();
    expect(settings?.refund?.title).toBe("12か月プランの期間の途中で退会するときの返金");
    // 月額のプランには出さない
    expect(
      await withSubscription({
        provider: "stripe",
        status: "active",
        cancel_at_period_end: false,
        plan_months: 1,
        current_period_end: periodEnd,
      }),
    ).toMatchObject({ membership: "stripe", refund: null });
  });

  it("解約できる有料会員なら、申し込みの手段を返す（退会の手前の画面。設計判断 125）", async () => {
    const withSubscription = (subscription: unknown) =>
      loadSettings(
        fakeSupabase(activeProfile, null, { email: "a@example.com" }, null, subscription),
        "u1",
      );
    expect(
      await withSubscription({
        provider: "google_play",
        status: "active",
        cancel_at_period_end: false,
      }),
    ).toMatchObject({ membership: "google_play" });
    expect(
      await withSubscription({
        provider: "stripe",
        status: "past_due",
        cancel_at_period_end: false,
      }),
    ).toMatchObject({ membership: "stripe" });
    // 解約の予約が済んでいる・終わった有料会員には出さない
    expect(
      await withSubscription({ provider: "stripe", status: "active", cancel_at_period_end: true }),
    ).toMatchObject({ membership: null });
    expect(
      await withSubscription({
        provider: "stripe",
        status: "canceled",
        cancel_at_period_end: false,
      }),
    ).toMatchObject({ membership: null });
  });

  it("位置情報を使っていれば、その設定を返す。登録の途中の人には欄を出さない（設計判断 118）", async () => {
    const settings = await loadSettings(
      fakeSupabase(
        activeProfile,
        null,
        { email: "a@example.com" },
        {
          max_distance_km: 30,
          updated_at: "2026-11-26T01:00:00Z",
        },
      ),
      "u1",
    );
    expect(settings?.location).toEqual({
      enabled: true,
      maxDistanceKm: 30,
      updatedAt: "2026-11-26T01:00:00Z",
    });
    const onboarding = await loadSettings(
      fakeSupabase({ ...activeProfile, status: "onboarding" }),
      "u1",
    );
    expect(onboarding?.location).toBeNull();
  });

  it("登録の途中なら、お休みは切り替えられない（API と同じ条件）", async () => {
    const settings = await loadSettings(
      fakeSupabase({ ...activeProfile, status: "onboarding", consented_at: null }),
      "u1",
    );
    expect(settings).toMatchObject({ canPause: false, inService: false, blocked: false });
    // 質問票を答え終える前は、あなたのAIの画面を開けない
    expect(
      await loadSettings(
        fakeSupabase({ ...activeProfile, questionnaire_completed_at: null }),
        "u1",
      ),
    ).toMatchObject({ canOpenAgent: false });
  });

  it("登録が済んでいるかは、サーバーから読んだいまの規約の版で判定する（設計判断 175）", async () => {
    const agreed = { ...activeProfile, terms_version: "2026-11-30" };
    expect(
      await loadSettings(fakeSupabase(agreed), "u1", Promise.resolve("2026-11-30")),
    ).toMatchObject({ inService: true });
    // サーバーで改定されていたら、同意し直すまでプロフィールの変更の案内は出さない
    expect(
      await loadSettings(fakeSupabase(agreed), "u1", Promise.resolve("2026-12-10")),
    ).toMatchObject({ inService: false });
  });

  it("お休み中も切り替えられる。利用停止なら blocked", async () => {
    expect(
      await loadSettings(fakeSupabase({ ...activeProfile, status: "paused" }), "u1"),
    ).toMatchObject({ canPause: true, blocked: false });
    expect(
      await loadSettings(fakeSupabase({ ...activeProfile, status: "banned" }), "u1"),
    ).toMatchObject({ canPause: false, blocked: true });
  });

  it("プロフィールがなければ null、読めなければ例外", async () => {
    expect(await loadSettings(fakeSupabase(null), "u1")).toBeNull();
    await expect(loadSettings(fakeSupabase(null, new Error("down")), "u1")).rejects.toThrow("down");
  });

  it("メールアドレスは Auth から読み、変更の確認を待っているアドレスも返す", async () => {
    expect(
      await loadSettings(
        fakeSupabase(activeProfile, null, { email: "a@example.com", new_email: "b@example.com" }),
        "u1",
      ),
    ).toMatchObject({ email: "a@example.com", pendingEmail: "b@example.com" });
  });
});
