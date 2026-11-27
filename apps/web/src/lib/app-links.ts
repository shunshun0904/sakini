import { APP_LINK_EXACT_PATHS, APP_LINK_PATH_PREFIXES } from "@sakini/shared";

/**
 * アプリで開くリンクの確認用ファイル（設計判断 99）。
 *   /.well-known/assetlinks.json              Android の App Links
 *   /.well-known/apple-app-site-association   iOS のユニバーサルリンク
 * どちらも、アプリの ID が設定されているときだけ返す（ない間は 404。リンクはブラウザで開く）。
 * 値は秘密ではない（ストアのアプリの ID と、署名の証明書の指紋）。
 */

/** Android のパッケージ名（例：jp.example.sakini） */
export const ANDROID_PACKAGE = /^[a-zA-Z][\w]*(\.[a-zA-Z][\w]*)+$/;
/** 署名の証明書の SHA-256 の指紋（AA:BB:… の32組） */
const SHA256_FINGERPRINT = /^([0-9A-F]{2}:){31}[0-9A-F]{2}$/;
/** iOS のアプリの ID（チーム ID.バンドル ID） */
const APPLE_APP_ID = /^[A-Z0-9]{10}\.[a-zA-Z][\w-]*(\.[a-zA-Z][\w-]*)+$/;

export type AppLinkEnv = {
  ANDROID_APP_PACKAGE?: string;
  /** カンマ区切り（Google Play のアプリ署名の鍵と、アップロード鍵など） */
  ANDROID_APP_CERT_SHA256?: string;
  APPLE_APP_ID?: string;
};

export function assetLinks(env: AppLinkEnv): unknown[] | null {
  const pkg = env.ANDROID_APP_PACKAGE?.trim() ?? "";
  const fingerprints = (env.ANDROID_APP_CERT_SHA256 ?? "")
    .split(",")
    .map((f) => f.trim().toUpperCase())
    .filter(Boolean);
  if (!ANDROID_PACKAGE.test(pkg) || fingerprints.length === 0) return null;
  if (!fingerprints.every((f) => SHA256_FINGERPRINT.test(f))) return null;
  return [
    {
      relation: ["delegate_permission/common.handle_all_urls"],
      target: {
        namespace: "android_app",
        package_name: pkg,
        sha256_cert_fingerprints: fingerprints,
      },
    },
  ];
}

export function appleAppSiteAssociation(env: AppLinkEnv): unknown | null {
  const appId = env.APPLE_APP_ID?.trim() ?? "";
  if (!APPLE_APP_ID.test(appId)) return null;
  return {
    applinks: {
      details: [
        {
          appIDs: [appId],
          components: [
            ...APP_LINK_EXACT_PATHS.map((path) => ({ "/": path })),
            ...APP_LINK_PATH_PREFIXES.map((prefix) => ({ "/": `${prefix}*` })),
          ],
        },
      ],
    },
  };
}

/** JSON で返す（どちらも、転送せずに application/json で返す必要がある） */
export function jsonOrNotFound(body: unknown | null): Response {
  if (body === null) return new Response("Not Found", { status: 404 });
  return new Response(JSON.stringify(body), {
    headers: {
      "Content-Type": "application/json",
      "Cache-Control": "public, max-age=3600",
    },
  });
}
