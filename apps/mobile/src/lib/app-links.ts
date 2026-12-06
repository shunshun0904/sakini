import { opensInApp } from "@sakini/shared";

/** Web とアプリで、画面の場所が違うもの（Web のホームは /home、アプリのホームは /） */
const WEB_TO_APP: Record<string, string> = { "/home": "/" };

const WEB_LINK = /^https?:\/\/[^/?#]+(\/[^?#]*)?(\?[^#]*)?/i;

/**
 * リンク（招待リンクやメールのリンク。https://<サイト>/home など）でアプリが開いたときの道のりを、
 * アプリの画面の場所に直す（設計判断 99）。アプリで開くと決めた道のり以外は、ホームを開く。
 * sakini:// のリンクとアプリの中の道のりは、そのまま
 */
export function appPathFromLink(link: string): string {
  const match = WEB_LINK.exec(link);
  if (!match) return link;
  const pathname = (match[1] ?? "/").replace(/\/+$/, "") || "/";
  if (!opensInApp(pathname)) return "/";
  return (WEB_TO_APP[pathname] ?? pathname) + (match[2] ?? "");
}

/** Google・LINE でのログインから戻ってくる、アプリの中の道のり（ビルドしたアプリでは sakini://auth/callback。設計判断 210・212） */
export const OAUTH_CALLBACK_PATH = "auth/callback";

/**
 * Google・LINE でのログインから戻ってきたリンクか（sakini://auth/callback?code=…。Expo Go では exp://…/--/auth/callback）。
 * このリンクは、ログインを始めた処理（lib/oauth-sign-in.ts）が受け取る。画面は移さない（+native-intent で止める）。
 * https のリンク（Web の /auth/callback）は、アプリのリンクではないので含めない
 */
export function isOAuthCallbackLink(link: string): boolean {
  const base = link.split(/[?#]/, 1)[0] ?? "";
  if (/^https?:/i.test(base)) return false;
  return new RegExp(`(?:^|/)${OAUTH_CALLBACK_PATH}/?$`).test(base);
}
