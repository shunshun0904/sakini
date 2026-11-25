import { describe, expect, it } from "vitest";
import { appleAppSiteAssociation, assetLinks, jsonOrNotFound } from "./app-links";

const FINGERPRINT = Array.from({ length: 32 }, (_, i) => (i * 7).toString(16).padStart(2, "0"))
  .join(":")
  .toUpperCase();

describe("アプリで開くリンクの確認用ファイル（設計判断 99）", () => {
  it("Android：パッケージ名と証明書の指紋があるときだけ返す", () => {
    expect(assetLinks({})).toBeNull();
    expect(assetLinks({ ANDROID_APP_PACKAGE: "jp.example.sakini" })).toBeNull();
    expect(
      assetLinks({
        ANDROID_APP_PACKAGE: "jp.example.sakini",
        ANDROID_APP_CERT_SHA256: "not-a-hash",
      }),
    ).toBeNull();
    const body = assetLinks({
      ANDROID_APP_PACKAGE: "jp.example.sakini",
      ANDROID_APP_CERT_SHA256: ` ${FINGERPRINT.toLowerCase()} ,${FINGERPRINT}`,
    });
    expect(body).toEqual([
      {
        relation: ["delegate_permission/common.handle_all_urls"],
        target: {
          namespace: "android_app",
          package_name: "jp.example.sakini",
          sha256_cert_fingerprints: [FINGERPRINT, FINGERPRINT],
        },
      },
    ]);
  });

  it("iOS：アプリの ID があるときだけ、アプリで開く道のりを返す", () => {
    expect(appleAppSiteAssociation({ APPLE_APP_ID: "jp.example.sakini" })).toBeNull();
    const body = appleAppSiteAssociation({ APPLE_APP_ID: "ABCDE12345.jp.example.sakini" }) as {
      applinks: { details: { appIDs: string[]; components: { "/": string }[] }[] };
    };
    const detail = body.applinks.details[0];
    expect(detail?.appIDs).toEqual(["ABCDE12345.jp.example.sakini"]);
    const paths = detail?.components.map((c) => c["/"]);
    expect(paths).toContain("/invite/*");
    expect(paths).toContain("/home");
    // 支払いへ行き着く画面は入れない（設計判断 70）
    expect(paths).not.toContain("/pricing");
  });

  it("設定がなければ 404、あれば転送せずに JSON で返す", async () => {
    expect(jsonOrNotFound(null).status).toBe(404);
    const response = jsonOrNotFound({ ok: true });
    expect(response.status).toBe(200);
    expect(response.headers.get("Content-Type")).toBe("application/json");
    expect(await response.json()).toEqual({ ok: true });
  });
});
