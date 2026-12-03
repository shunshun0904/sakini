import { TERMS_VERSION } from "@sakini/shared";
import { TERMS_VERSION_TTL_MS, currentTermsVersion, forgetTermsVersion } from "./terms-version";

type Api = Parameters<typeof currentTermsVersion>[0];

function fakeApi(...results: (string | Error)[]) {
  const termsVersion = jest.fn();
  for (const result of results) {
    if (result instanceof Error) termsVersion.mockRejectedValueOnce(result);
    else termsVersion.mockResolvedValueOnce({ termsVersion: result });
  }
  return { termsVersion } as Api & { termsVersion: jest.Mock };
}

const NOW = Date.parse("2026-12-03T12:00:00Z");

beforeEach(() => {
  forgetTermsVersion();
});

describe("いまの規約の版（設計判断 175）", () => {
  it("サーバーの版を読み、10分は覚えておく（画面を開くたびには読まない）", async () => {
    const api = fakeApi("2026-12-10", "2026-12-20");
    await expect(currentTermsVersion(api, NOW)).resolves.toBe("2026-12-10");
    await expect(currentTermsVersion(api, NOW + TERMS_VERSION_TTL_MS - 1)).resolves.toBe(
      "2026-12-10",
    );
    expect(api.termsVersion).toHaveBeenCalledTimes(1);
    // 10分たったら読み直す（改定して Web を出し直すと、遅くともこの長さで同意の画面が出る）
    await expect(currentTermsVersion(api, NOW + TERMS_VERSION_TTL_MS)).resolves.toBe("2026-12-20");
    expect(api.termsVersion).toHaveBeenCalledTimes(2);
  });

  it("読めないときは、前に読んだ版を、まだ読めていなければアプリに組み込んだ版を使う", async () => {
    await expect(currentTermsVersion(fakeApi(new Error("offline")), NOW)).resolves.toBe(
      TERMS_VERSION,
    );
    const api = fakeApi("2026-12-10", new Error("offline"));
    await currentTermsVersion(api, NOW);
    await expect(currentTermsVersion(api, NOW + TERMS_VERSION_TTL_MS)).resolves.toBe("2026-12-10");
  });

  it("同時に読みに行っても、問い合わせは1回", async () => {
    const api = fakeApi("2026-12-10");
    const versions = await Promise.all([
      currentTermsVersion(api, NOW),
      currentTermsVersion(api, NOW),
    ]);
    expect(versions).toEqual(["2026-12-10", "2026-12-10"]);
    expect(api.termsVersion).toHaveBeenCalledTimes(1);
  });

  it("忘れたら、次は読み直す（同意を送って、版が古いと断られたとき）", async () => {
    const api = fakeApi("2026-12-10", "2026-12-20");
    await currentTermsVersion(api, NOW);
    forgetTermsVersion();
    await expect(currentTermsVersion(api, NOW + 1)).resolves.toBe("2026-12-20");
    expect(api.termsVersion).toHaveBeenCalledTimes(2);
  });
});
