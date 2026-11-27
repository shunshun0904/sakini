import { installAttribution, type InstallAttributionDeps } from "./install-attribution";

jest.mock("expo-application", () => ({
  getInstallReferrerAsync: jest.fn(),
  getInstallationTimeAsync: jest.fn(),
}));

const INSTALLED_AT = new Date("2026-11-20T01:02:03.000Z");

function deps(overrides: Partial<InstallAttributionDeps> = {}): InstallAttributionDeps {
  return {
    platform: "android",
    readReferrer: jest.fn(async () => "utm_source=google&utm_medium=cpc&utm_campaign=spring"),
    readInstalledAt: jest.fn(async () => INSTALLED_AT),
    ...overrides,
  };
}

describe("Google Play の参照元から読む来た元（設計判断 130）", () => {
  it("広告などのリンクの utm と、アプリを入れた時刻を返す", async () => {
    await expect(installAttribution(deps())).resolves.toEqual({
      source: "google",
      medium: "cpc",
      campaign: "spring",
      landedAt: "2026-11-20T01:02:03.000Z",
    });
  });

  it("ストアで見つけて入れたときは、Google Play が渡す来た元（organic）を返す", async () => {
    await expect(
      installAttribution(
        deps({ readReferrer: async () => "utm_source=google-play&utm_medium=organic" }),
      ),
    ).resolves.toEqual({
      source: "google-play",
      medium: "organic",
      campaign: null,
      landedAt: "2026-11-20T01:02:03.000Z",
    });
  });

  it("Android でなければ読まない（iOS はまだ公開していない）", async () => {
    const d = deps({ platform: "ios" });
    await expect(installAttribution(d)).resolves.toBeUndefined();
    expect(d.readReferrer).not.toHaveBeenCalled();
  });

  it("参照元が読めない・来た元がない・形が違うときは送らない（登録は止めない）", async () => {
    await expect(
      installAttribution(
        deps({
          readReferrer: async () => {
            throw new Error("Install Referrer を使えない");
          },
        }),
      ),
    ).resolves.toBeUndefined();
    await expect(
      installAttribution(deps({ readReferrer: async () => "" })),
    ).resolves.toBeUndefined();
    await expect(
      installAttribution(deps({ readReferrer: async () => "utm_source=taro%40example.com" })),
    ).resolves.toBeUndefined();
  });

  it("入れた時刻が読めなければ、時刻なしで送る（サーバーは送った時刻で数える）", async () => {
    await expect(
      installAttribution(
        deps({
          readInstalledAt: async () => {
            throw new Error("読めない");
          },
        }),
      ),
    ).resolves.toEqual({ source: "google", medium: "cpc", campaign: "spring" });
    await expect(
      installAttribution(deps({ readInstalledAt: async () => new Date(Number.NaN) })),
    ).resolves.toEqual({ source: "google", medium: "cpc", campaign: "spring" });
  });
});
