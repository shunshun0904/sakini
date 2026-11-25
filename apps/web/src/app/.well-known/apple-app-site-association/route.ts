import { appleAppSiteAssociation, jsonOrNotFound } from "@/lib/app-links";

/** iOS のユニバーサルリンクの確認用（設計判断 99）。アプリの ID が設定されているときだけ返す */
export function GET() {
  return jsonOrNotFound(appleAppSiteAssociation({ APPLE_APP_ID: process.env.APPLE_APP_ID }));
}
