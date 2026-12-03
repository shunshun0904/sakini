import { attributionFromQuery } from "@sakini/shared";

/**
 * Google アナリティクス（GA4。設計判断 121）。
 * GA の規約は、個人を特定できる情報を Google に送ることを禁じている。利用者 ID・メールアドレスは送らない。
 * 画面の URL は、お相手・メッセージの番号と招待コードを決まった文字に置き換え、問い合わせ（? より後ろ）と # は送らない。
 * ただし、広告などのリンクに付いた utm の来た元・媒体・キャンペーンだけは、決まった形の値のときに残す
 * （GA で広告ごとの訪問を見るため。設計判断 129）
 */

/** 測定 ID（G- で始まる英数字）。画面に埋め込むので、ほかの形は空として扱う（読み込まない） */
export function measurementIdOf(value: string | undefined): string {
  const id = (value ?? "").trim();
  return /^G-[A-Z0-9]{4,20}$/.test(id) ? id : "";
}

/**
 * 読み込まない画面（管理画面と、運営者の二要素認証。メールのリンクを開いた画面（/auth/confirm）は、
 * URL にリンクのトークンが入るので測らない。設計判断 183）
 */
const EXCLUDED_PREFIXES = ["/admin", "/operator", "/auth"];

export function isAnalyticsExcluded(pathname: string): boolean {
  return EXCLUDED_PREFIXES.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`),
  );
}

/** URL に番号やコードが入る画面。決まった文字に置き換える */
const DYNAMIC_ROUTES: readonly (readonly [RegExp, string])[] = [
  [/^\/proposals\/[^/]+/, "/proposals/[id]"],
  [/^\/messages\/[^/]+/, "/messages/[matchId]"],
  [/^\/invite\/[^/]+/, "/invite/[code]"],
];

/** 決めた画面のほかにも、UUID の形の部分は置き換える（画面を足したときの漏れを防ぐ） */
const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;

/** GA に送る画面のパス */
export function analyticsPath(pathname: string): string {
  let path = pathname.split(/[?#]/)[0] || "/";
  for (const [pattern, name] of DYNAMIC_ROUTES) {
    path = path.replace(pattern, name);
  }
  return path.replace(UUID, "[id]");
}

/**
 * GA に送る問い合わせ：utm の来た元・媒体・キャンペーンだけを、決まった形の値のときに残す（設計判断 129）。
 * ほかの問い合わせ（キーワードの utm_term なども）は送らない。来た元がなければ空
 */
export function analyticsSearch(search: string): string {
  const attribution = attributionFromQuery(search);
  if (!attribution) return "";
  const params: string[] = [];
  const add = (name: string, value: string | null) => {
    if (value !== null) params.push(`${name}=${encodeURIComponent(value)}`);
  };
  add("utm_source", attribution.source);
  add("utm_medium", attribution.medium);
  add("utm_campaign", attribution.campaign);
  return `?${params.join("&")}`;
}

/** GA に送る画面の URL（GA は、プロトコルから始まる URL を求める）。search は画面の「?」から後ろ */
export function analyticsPageLocation(origin: string, pathname: string, search = ""): string {
  return `${origin}${analyticsPath(pathname)}${analyticsSearch(search)}`;
}

/**
 * GA に送る参照元。同じサイトなら置き換えた URL、ほかのサイトならドメインまで（パスと問い合わせは送らない）。
 * なければ undefined
 */
export function analyticsReferrer(referrer: string, origin: string): string | undefined {
  if (!referrer) return undefined;
  try {
    const url = new URL(referrer);
    if (url.origin === origin) return analyticsPageLocation(origin, url.pathname);
    return `${url.origin}/`;
  } catch {
    return undefined;
  }
}
