import { TERMS_VERSION } from "@sakini/shared";
import { prepareJpeg, uploadJpeg } from "./images";
import type { LoadedState } from "./onboarding";
import { addPhoto, loadProfileData, makeFirstPhoto, removePhoto, type OwnPhoto } from "./profile";
import type { AppSupabase } from "./supabase";

jest.mock("./images", () => ({
  IMAGE_MAX_SIDE: { document: 2400, selfie: 1600, photo: 1600 },
  prepareJpeg: jest.fn(),
  uploadJpeg: jest.fn(),
}));

const mockedPrepare = jest.mocked(prepareJpeg);
const mockedUpload = jest.mocked(uploadJpeg);

function state(completed: boolean): LoadedState {
  const profile = {
    status: "onboarding",
    consented_at: "2026-11-24T00:00:00Z",
    terms_version: TERMS_VERSION,
    prefecture: "13",
    age_verified_at: null,
    questionnaire_completed_at: completed ? "2026-11-24T01:00:00Z" : null,
  };
  return {
    profile,
    profileRow: profile,
    latestAgeVerificationStatus: "pending",
    hasActivePersona: false,
  } as unknown as LoadedState;
}

/** 質問票の回答・写真・提供エリアを返す Supabase の代わり */
function fakeSupabase({
  insertError = null,
  deleteError = null,
  rpcError = null,
}: { insertError?: unknown; deleteError?: unknown; rpcError?: unknown } = {}) {
  const calls: unknown[][] = [];
  const removed: string[][] = [];
  const inserted: unknown[] = [];
  const tables: Record<string, unknown[]> = {
    questionnaire_answers: [
      { question_id: "display_name", answer: "ゆうた" },
      { question_id: "interests", answer: ["travel"] },
    ],
    photos: [{ id: "p1", storage_path: "u1/a.jpg", review_status: "approved" }],
  };
  const from = (table: string) => {
    const chain = {
      select: () => chain,
      eq: () => chain,
      order: () => chain,
      insert: (row: unknown) => {
        inserted.push(row);
        return chain;
      },
      delete: () => ({ eq: async () => ({ error: deleteError }) }),
      single: async () =>
        insertError
          ? { data: null, error: insertError }
          : {
              data: { id: "p2", storage_path: "u1/new.jpg", review_status: "pending" },
              error: null,
            },
      then: (resolve: (value: { data: unknown[]; error: null }) => unknown) =>
        Promise.resolve({ data: tables[table] ?? [], error: null }).then(resolve),
    };
    return chain;
  };
  const supabase = {
    from,
    rpc: async (...args: unknown[]) => {
      calls.push(args);
      return { data: ["13", "14"], error: rpcError };
    },
    storage: {
      from: () => ({
        createSignedUrls: async (paths: string[]) => ({
          data: paths.map((path) => ({ path, signedUrl: `https://signed/${path}` })),
          error: null,
        }),
        createSignedUrl: async (path: string) => ({
          data: { signedUrl: `https://signed/${path}` },
          error: null,
        }),
        remove: async (paths: string[]) => {
          removed.push(paths);
          return { data: [], error: null };
        },
      }),
    },
  } as unknown as AppSupabase;
  return { supabase, removed, inserted, calls };
}

describe("loadProfileData", () => {
  it("回答・自分の写真（署名付きURL）・提供エリア・住んでいる都道府県を読む", async () => {
    const { supabase } = fakeSupabase();
    expect(await loadProfileData(supabase, "u1", state(false))).toEqual({
      answers: { display_name: "ゆうた", interests: ["travel"] },
      photos: [
        {
          id: "p1",
          storagePath: "u1/a.jpg",
          reviewStatus: "approved",
          signedUrl: "https://signed/u1/a.jpg",
        },
      ],
      serviceArea: ["13", "14"],
      homePrefecture: "13",
      alreadyCompleted: false,
    });
    expect((await loadProfileData(supabase, "u1", state(true))).alreadyCompleted).toBe(true);
  });
});

const own = (id: string): OwnPhoto => ({
  id,
  storagePath: `u1/${id}.jpg`,
  reviewStatus: "approved",
  signedUrl: null,
});

describe("addPhoto・makeFirstPhoto・removePhoto", () => {
  beforeEach(() => {
    mockedPrepare.mockReset();
    mockedUpload.mockReset();
  });

  it("JPEG に整えて送り、並びの位置を付けて登録する", async () => {
    mockedPrepare.mockResolvedValue(new ArrayBuffer(8));
    mockedUpload.mockResolvedValue("u1/new.jpg");
    const { supabase, inserted, calls } = fakeSupabase();
    expect(await addPhoto(supabase, "u1", "file:///new.jpg", [own("p1")])).toEqual({
      ok: true,
      photo: {
        id: "p2",
        storagePath: "u1/new.jpg",
        reviewStatus: "pending",
        signedUrl: "https://signed/u1/new.jpg",
      },
    });
    expect(mockedPrepare).toHaveBeenCalledWith("file:///new.jpg", 1600);
    expect(mockedUpload.mock.calls[0]?.[1]).toBe("photos");
    // 削除で空いた番号を詰めてから、最後に並べる
    expect(calls).toEqual([["set_first_photo", { p_photo_id: "p1" }]]);
    expect(inserted).toEqual([{ user_id: "u1", storage_path: "u1/new.jpg", sort_order: 1 }]);
  });

  it("登録できなければ送った画像を消し、上限なら枚数を知らせる", async () => {
    mockedPrepare.mockResolvedValue(new ArrayBuffer(8));
    mockedUpload.mockResolvedValue("u1/new.jpg");
    const { supabase, removed } = fakeSupabase({ insertError: { hint: "photo_limit" } });
    expect(await addPhoto(supabase, "u1", "file:///new.jpg", [])).toEqual({
      ok: false,
      message: "写真は6枚までです。",
    });
    expect(removed).toEqual([["u1/new.jpg"]]);
  });

  it("画像を読めない・送れないときは、それぞれの文言を返す", async () => {
    const { supabase } = fakeSupabase();
    mockedPrepare.mockRejectedValueOnce(new Error("broken"));
    expect(await addPhoto(supabase, "u1", "file:///x.jpg", [])).toMatchObject({ ok: false });
    mockedPrepare.mockResolvedValue(new ArrayBuffer(8));
    mockedUpload.mockResolvedValue(null);
    expect(await addPhoto(supabase, "u1", "file:///x.jpg", [])).toEqual({
      ok: false,
      message: "写真をアップロードできませんでした。",
    });
  });

  it("1枚目を選ぶ。できなければ false を返す", async () => {
    const ok = fakeSupabase();
    expect(await makeFirstPhoto(ok.supabase, "p2")).toBe(true);
    expect(ok.calls).toEqual([["set_first_photo", { p_photo_id: "p2" }]]);
    const failing = fakeSupabase({ rpcError: { code: "P0002" } });
    expect(await makeFirstPhoto(failing.supabase, "p2")).toBe(false);
  });

  it("消すときは行を消してから画像を消す。行を消せなければ画像は残す", async () => {
    const photo = {
      id: "p1",
      storagePath: "u1/a.jpg",
      reviewStatus: "approved" as const,
      signedUrl: null,
    };
    const ok = fakeSupabase();
    expect(await removePhoto(ok.supabase, photo)).toBe(true);
    expect(ok.removed).toEqual([["u1/a.jpg"]]);
    const failing = fakeSupabase({ deleteError: { message: "denied" } });
    expect(await removePhoto(failing.supabase, photo)).toBe(false);
    expect(failing.removed).toEqual([]);
  });
});
