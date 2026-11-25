import { CAPTCHA_PAGE_PATH, TURNSTILE_ORIGIN } from "@sakini/shared";

/**
 * CAPTCHA（Cloudflare Turnstile。設計判断 109）。アプリでは Turnstile が動かないため、
 * Web の確認の画面（/captcha）を WebView で開き、トークンを受け取る。
 */

/** WebView で開く確認の画面の URL（webUrl の末尾に / は付かない。env.ts） */
export function captchaPageUrl(webUrl: string): string {
  return `${webUrl}${CAPTCHA_PAGE_PATH}`;
}

/** スキームとホスト（ポートを含む）と、パスに分ける。URL の作りに頼らず、http(s) だけを読む */
const URL_PARTS = /^(https?:\/\/[^/?#]+)([^?#]*)/i;

function originAndPath(url: string): { origin: string; path: string } | null {
  const match = URL_PARTS.exec(url);
  if (!match?.[1]) return null;
  return { origin: match[1].toLowerCase(), path: match[2] || "/" };
}

/**
 * WebView が進んでよい先か。確認の画面そのものと、Turnstile の部品（Cloudflare）だけを許す。
 * ほかの Web（ログイン後の画面・料金プランなど）へは進ませない（アプリから支払いへ行き着く Web を開かない。設計判断 70）
 */
export function isAllowedCaptchaNavigation(url: string, webUrl: string): boolean {
  if (url === "about:blank" || url === "about:srcdoc") return true;
  const target = originAndPath(url);
  const web = originAndPath(webUrl);
  if (!target || !web) return false;
  if (target.origin === TURNSTILE_ORIGIN) return true;
  return (
    target.origin === web.origin &&
    (target.path === CAPTCHA_PAGE_PATH || target.path === `${CAPTCHA_PAGE_PATH}/`)
  );
}
