import { assetLinks, jsonOrNotFound } from "@/lib/app-links";

/** Android の App Links の確認用（設計判断 99）。アプリの ID が設定されているときだけ返す */
export function GET() {
  return jsonOrNotFound(
    assetLinks({
      ANDROID_APP_PACKAGE: process.env.ANDROID_APP_PACKAGE,
      ANDROID_APP_CERT_SHA256: process.env.ANDROID_APP_CERT_SHA256,
    }),
  );
}
