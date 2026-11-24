import { checkUpdate } from "./app-version";

jest.mock("expo-constants", () => ({
  __esModule: true,
  default: { expoConfig: { version: "0.1.0" } },
}));

function fakeSupabase(result: { data: unknown; error: unknown }) {
  return { rpc: jest.fn().mockResolvedValue(result) } as unknown as Parameters<
    typeof checkUpdate
  >[0];
}

describe("アプリの最低バージョン", () => {
  it("最低バージョンより古ければ、アップデートを求める（いまのバージョンは app.json の version）", async () => {
    const supabase = fakeSupabase({ data: [{ min_app_version: "0.2.0" }], error: null });
    await expect(checkUpdate(supabase)).resolves.toEqual({
      required: true,
      current: "0.1.0",
      minimum: "0.2.0",
    });
    expect(supabase.rpc).toHaveBeenCalledWith("app_requirements");
  });

  it("同じか新しければ、求めない", async () => {
    await expect(
      checkUpdate(fakeSupabase({ data: [{ min_app_version: "0.1.0" }], error: null })),
    ).resolves.toEqual({ required: false });
    await expect(
      checkUpdate(fakeSupabase({ data: [{ min_app_version: "0.0.0" }], error: null })),
    ).resolves.toEqual({ required: false });
  });

  it("読めないとき（電波が悪いなど）は、使えなくしない", async () => {
    await expect(
      checkUpdate(fakeSupabase({ data: null, error: { message: "offline" } })),
    ).resolves.toEqual({ required: false });
    await expect(checkUpdate(fakeSupabase({ data: [], error: null }))).resolves.toEqual({
      required: false,
    });
  });
});
