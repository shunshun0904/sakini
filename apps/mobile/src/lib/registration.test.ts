import { ApiError } from "@sakini/api-client";
import { PATHS, TERMS_VERSION } from "@sakini/shared";
import { prepareJpeg, uploadJpeg } from "./images";
import type { LoadedState } from "./onboarding";
import { loadAgeData, loadServiceArea, submitAgeVerification } from "./registration";
import type { AppSupabase } from "./supabase";

jest.mock("./images", () => ({
  IMAGE_MAX_SIDE: { document: 2400, selfie: 1600, photo: 1600 },
  prepareJpeg: jest.fn(),
  uploadJpeg: jest.fn(),
}));

const mockedPrepare = jest.mocked(prepareJpeg);
const mockedUpload = jest.mocked(uploadJpeg);

/** 年齢確認の最新1件と、DB 関数の戻り値を返す Supabase の代わり */
function fakeSupabase(latest: Record<string, unknown> | null, rpcs: Record<string, unknown> = {}) {
  const chain = {
    select: () => chain,
    eq: () => chain,
    order: () => chain,
    limit: () => chain,
    maybeSingle: async () => ({ data: latest, error: null }),
  };
  return {
    from: () => chain,
    rpc: async (name: string) =>
      name in rpcs
        ? { data: rpcs[name], error: null }
        : { data: null, error: { message: "unknown" } },
  } as unknown as AppSupabase;
}

/** 出し直しの上限に達していない（age_verification_retry の戻り値） */
const OPEN = [{ rejections: 0, max_rejections: 3, blocked: false }];

function state(
  overrides: Partial<LoadedState["profile"]> = {},
  status: LoadedState["latestAgeVerificationStatus"] = null,
) {
  const profile = {
    status: "onboarding" as const,
    consented_at: "2026-11-24T00:00:00Z",
    terms_version: TERMS_VERSION,
    prefecture: "13",
    age_verified_at: null,
    questionnaire_completed_at: null,
    birth_date: "1995-04-03",
    ...overrides,
  };
  return {
    profile,
    profileRow: profile,
    latestAgeVerificationStatus: status,
    hasActivePersona: false,
  } as unknown as LoadedState;
}

describe("loadServiceArea", () => {
  it("提供エリアを読む。読めなければ全国として扱う", async () => {
    expect(
      await loadServiceArea(fakeSupabase(null, { get_service_area_prefectures: ["13"] })),
    ).toEqual(["13"]);
    expect(await loadServiceArea(fakeSupabase(null))).toHaveLength(47);
  });
});

describe("loadAgeData", () => {
  it("申請がまだなら、サーバーが選んだポーズでフォームを出す", async () => {
    const data = await loadAgeData(
      fakeSupabase(null, { age_verification_retry: OPEN, issue_selfie_pose: "thumbs_up" }),
      "u1",
      state(),
    );
    expect(data).toEqual({
      kind: "form",
      pose: "thumbs_up",
      birthDate: "1995-04-03",
      rejectReason: null,
      reverification: false,
      agentReady: false,
    });
  });

  it("あなたのAIができてから来たら、最後の手続きだと伝える（設計判断 135）", async () => {
    const data = await loadAgeData(
      fakeSupabase(null, { age_verification_retry: OPEN, issue_selfie_pose: "thumbs_up" }),
      "u1",
      {
        ...state({ questionnaire_completed_at: "2026-11-24T01:00:00Z" }),
        hasActivePersona: true,
      } as LoadedState,
    );
    expect(data).toMatchObject({ kind: "form", agentReady: true });
  });

  it("本人確認のやり直しを頼まれたら、承認済みでもフォームを出す（設計判断 83）", async () => {
    const supabase = fakeSupabase(
      { status: "approved", document_type: "passport", reject_reason: null, created_at: "x" },
      { age_verification_retry: OPEN, issue_selfie_pose: "peace" },
    );
    const requested = state(
      {
        status: "active",
        age_verified_at: "2026-11-01T00:00:00Z",
        reverification_requested_at: "2026-11-25T00:00:00Z",
      } as Partial<LoadedState["profile"]>,
      "approved",
    );
    expect(await loadAgeData(supabase, "u1", requested)).toMatchObject({
      kind: "form",
      reverification: true,
      rejectReason: null,
    });
    // 出し直して審査を待つ間は、やり直しの審査中として出す（承認済みとは出さない）
    const waiting = fakeSupabase({
      status: "pending",
      document_type: "passport",
      reject_reason: null,
      created_at: "2026-11-25T01:00:00Z",
    });
    expect(
      await loadAgeData(
        waiting,
        "u1",
        state(
          {
            status: "active",
            age_verified_at: "2026-11-01T00:00:00Z",
            reverification_requested_at: "2026-11-25T00:00:00Z",
          } as Partial<LoadedState["profile"]>,
          "pending",
        ),
      ),
    ).toMatchObject({ kind: "status", approved: false, reverification: true });
  });

  it("却下されていたら、理由を付けてフォームを出す", async () => {
    const supabase = fakeSupabase(
      {
        status: "rejected",
        document_type: "passport",
        reject_reason: "ぼやけています",
        created_at: "x",
      },
      { age_verification_retry: OPEN, issue_selfie_pose: "peace" },
    );
    expect(await loadAgeData(supabase, "u1", state({}, "rejected"))).toMatchObject({
      kind: "form",
      rejectReason: "ぼやけています",
    });
  });

  it("却下が上限に達していたら、フォームの代わりにお問い合わせへの案内を出す（ポーズは選ばない）", async () => {
    const issuePose = jest.fn();
    const supabase = fakeSupabase(
      {
        status: "rejected",
        document_type: "passport",
        reject_reason: "書類の文字が読めません",
        created_at: "x",
      },
      { age_verification_retry: [{ rejections: 3, max_rejections: 3, blocked: true }] },
    );
    const rpc = supabase.rpc.bind(supabase);
    (supabase as unknown as { rpc: unknown }).rpc = (name: string) => {
      if (name === "issue_selfie_pose") issuePose();
      return rpc(name as never);
    };
    expect(await loadAgeData(supabase, "u1", state({}, "rejected"))).toEqual({
      kind: "blocked",
      rejectReason: "書類の文字が読めません",
    });
    expect(issuePose).not.toHaveBeenCalled();
  });

  it("知らないポーズが返ってきたら例外にする", async () => {
    await expect(
      loadAgeData(
        fakeSupabase(null, { age_verification_retry: OPEN, issue_selfie_pose: "wink" }),
        "u1",
        state(),
      ),
    ).rejects.toThrow();
  });

  it("申請したあとは審査の状況と、次に進む画面を出す", async () => {
    const supabase = fakeSupabase({
      status: "pending",
      document_type: "drivers_license",
      reject_reason: null,
      created_at: "2026-11-24T03:05:00Z",
    });
    expect(await loadAgeData(supabase, "u1", state({}, "pending"))).toEqual({
      kind: "status",
      approved: false,
      reverification: false,
      latest: {
        status: "pending",
        documentType: "drivers_license",
        rejectReason: null,
        createdAt: "2026-11-24T03:05:00Z",
      },
      next: PATHS.profile,
    });
  });
});

describe("submitAgeVerification", () => {
  const submission = {
    documentType: "drivers_license" as const,
    birthDate: "1995-04-03",
    familyName: "山田",
    givenName: "太郎",
    document: { uri: "file:///document.jpg", width: 4000, height: 3000 },
    selfie: { uri: "file:///selfie.jpg", width: 3000, height: 4000 },
  };
  const supabase = {} as AppSupabase;

  beforeEach(() => {
    mockedPrepare.mockReset();
    mockedUpload.mockReset();
  });

  it("書類と自撮りを整えて本人のフォルダへ送り、そのパスで申請する", async () => {
    mockedPrepare.mockImplementation(async (uri) => new TextEncoder().encode(uri).buffer);
    mockedUpload.mockResolvedValueOnce("u1/document.jpg").mockResolvedValueOnce("u1/selfie.jpg");
    const api = {
      submitAgeVerification: jest
        .fn()
        .mockResolvedValue({ id: "v1", status: "pending", next: PATHS.profile }),
    };

    const result = await submitAgeVerification({ supabase, api, userId: "u1", submission });
    expect(result).toEqual({ ok: true, next: PATHS.profile });
    // 書類は文字が読めるように大きめ、自撮りは小さめに整える
    expect(mockedPrepare.mock.calls).toEqual([
      ["file:///document.jpg", 2400],
      ["file:///selfie.jpg", 1600],
    ]);
    expect(mockedUpload.mock.calls.map((call) => [call[1], call[2]])).toEqual([
      ["id-documents", "u1"],
      ["id-documents", "u1"],
    ]);
    expect(api.submitAgeVerification).toHaveBeenCalledWith({
      documentType: "drivers_license",
      storagePath: "u1/document.jpg",
      selfiePath: "u1/selfie.jpg",
      birthDate: "1995-04-03",
      familyName: "山田",
      givenName: "太郎",
    });
  });

  it("画像を読めない・送れない・申請できないときは、それぞれの文言を返す", async () => {
    const api = { submitAgeVerification: jest.fn() };
    mockedPrepare.mockRejectedValueOnce(new Error("broken"));
    expect(await submitAgeVerification({ supabase, api, userId: "u1", submission })).toEqual({
      ok: false,
      message: "画像を読み込めませんでした。撮り直すか、別の画像を選んでください。",
    });

    mockedPrepare.mockResolvedValue(new ArrayBuffer(8));
    mockedUpload.mockResolvedValueOnce("u1/document.jpg").mockResolvedValueOnce(null);
    expect(await submitAgeVerification({ supabase, api, userId: "u1", submission })).toMatchObject({
      ok: false,
      message: expect.stringContaining("アップロードできませんでした"),
    });
    expect(api.submitAgeVerification).not.toHaveBeenCalled();

    mockedUpload.mockResolvedValue("u1/x.jpg");
    api.submitAgeVerification.mockRejectedValueOnce(
      new ApiError("conflict", "年齢確認はすでに申請済みです。", 409),
    );
    expect(await submitAgeVerification({ supabase, api, userId: "u1", submission })).toEqual({
      ok: false,
      message: "年齢確認はすでに申請済みです。",
    });
  });
});
