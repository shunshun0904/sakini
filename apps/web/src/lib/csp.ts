import { TURNSTILE_ORIGIN } from "@sakini/shared";

/**
 * Content-Security-Policy（設計判断 67）。
 * スクリプトは、ページごとに作る nonce が付いたもの（Next.js が自分のスクリプトに自動で付ける）と、
 * それが読み込んだものだけを動かす（'strict-dynamic'）。ほかの読み込み先は Supabase と Sentry（と、使うときは
 * Turnstile・Google アナリティクス）だけにする。
 * スタイルは、React の style 属性を使うため 'unsafe-inline' を残す（スクリプトほどの危険はない）。
 */
export type CspOptions = {
  nonce: string;
  /** Supabase の URL（DB・認証・Storage の署名付きURL・Realtime） */
  supabaseUrl: string;
  /** ブラウザのエラー監視（Sentry）の DSN。なければ送り先を足さない */
  sentryDsn?: string;
  /** 開発中（next dev）は React が eval を使う */
  isDev: boolean;
  /** https で動かしているとき（本番）は、http の読み込みを https に上げる */
  https: boolean;
  /**
   * CAPTCHA（Cloudflare Turnstile。設計判断 109）を使うとき。部品の枠（iframe）を Cloudflare から読めるようにする。
   * スクリプトは 'strict-dynamic' で動く。場所は、'strict-dynamic' を知らない古いブラウザのために足す
   */
  turnstile?: boolean;
  /**
   * Google アナリティクス（GA4。設計判断 121）を使うとき。計測を送る先（Google の CSP の手引きの GA4 の表）を足す。
   * gtag.js は nonce を付けて読み込み、'strict-dynamic' で動かす。script-src に googletagmanager.com は足さない
   * （だれでもタグを置ける場所なので、'strict-dynamic' を知らない古いブラウザで、ほかの人のタグまで動いてしまう）
   */
  googleAnalytics?: boolean;
};

/** GA4 が計測を送る先（img-src と connect-src） */
const GA_IMG_SOURCES = ["https://*.google-analytics.com", "https://*.googletagmanager.com"];
const GA_CONNECT_SOURCES = [
  "https://*.google-analytics.com",
  "https://*.analytics.google.com",
  "https://*.googletagmanager.com",
];

function originOf(url: string | undefined): string | null {
  if (!url) return null;
  try {
    return new URL(url).origin;
  } catch {
    return null;
  }
}

export function contentSecurityPolicy(options: CspOptions): string {
  const supabase = originOf(options.supabaseUrl);
  // Realtime は WebSocket（https なら wss、http なら ws）
  const realtime = supabase ? supabase.replace(/^http/, "ws") : null;
  const sentry = originOf(options.sentryDsn);
  const sources = (...values: (string | null | false)[]) =>
    values.filter((v): v is string => Boolean(v)).join(" ");

  const turnstile = options.turnstile ? TURNSTILE_ORIGIN : null;
  const gaImg = options.googleAnalytics ? GA_IMG_SOURCES : [];
  const gaConnect = options.googleAnalytics ? GA_CONNECT_SOURCES : [];

  const directives = [
    `default-src 'self'`,
    `script-src ${sources("'self'", `'nonce-${options.nonce}'`, "'strict-dynamic'", turnstile, options.isDev && "'unsafe-eval'")}`,
    `style-src 'self' 'unsafe-inline'`,
    `img-src ${sources("'self'", "blob:", "data:", supabase, ...gaImg)}`,
    `font-src 'self'`,
    `connect-src ${sources("'self'", supabase, realtime, sentry, ...gaConnect)}`,
    ...(turnstile ? [`frame-src ${turnstile}`] : []),
    // 通知を受け取るサービスワーカー（/sw.js。設計判断 252）。書かないと script-src の strict-dynamic で止まる
    `worker-src 'self'`,
    `object-src 'none'`,
    `base-uri 'self'`,
    `form-action 'self'`,
    `frame-ancestors 'none'`,
    ...(options.https ? ["upgrade-insecure-requests"] : []),
  ];
  return directives.join("; ");
}

/** ページごとに作る、推測できない値（Next.js のガイドと同じ作り方） */
export function createNonce(): string {
  return Buffer.from(crypto.randomUUID()).toString("base64");
}
