import { PATHS } from "@sakini/shared";
import { publicEnv } from "@/lib/env";

/**
 * 脆弱性を見つけた人への連絡先（security.txt。RFC 9116。設計判断 78）。
 * 連絡はお問い合わせフォーム（種類：セキュリティ）で受け付ける。Expires を過ぎると古い情報とみなされるので、
 * 毎年この日付を先へ延ばす（docs/deployment.md の「運用」）
 */
const SECURITY_TXT_EXPIRES = "2027-11-24T00:00:00.000Z";

export function GET() {
  const site = publicEnv.siteUrl;
  const body = [
    `Contact: ${site}${PATHS.contact}`,
    `Expires: ${SECURITY_TXT_EXPIRES}`,
    "Preferred-Languages: ja, en",
    `Canonical: ${site}/.well-known/security.txt`,
    "",
  ].join("\n");
  return new Response(body, {
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "Cache-Control": "public, max-age=86400",
    },
  });
}
