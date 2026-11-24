/**
 * Content-Security-Policy（設計判断 67）。
 * スクリプトは、ページごとに作る nonce が付いたもの（Next.js が自分のスクリプトに自動で付ける）と、
 * それが読み込んだものだけを動かす（'strict-dynamic'）。ほかの読み込み先は Supabase と Sentry だけにする。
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
};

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

  const directives = [
    `default-src 'self'`,
    `script-src ${sources("'self'", `'nonce-${options.nonce}'`, "'strict-dynamic'", options.isDev && "'unsafe-eval'")}`,
    `style-src 'self' 'unsafe-inline'`,
    `img-src ${sources("'self'", "blob:", "data:", supabase)}`,
    `font-src 'self'`,
    `connect-src ${sources("'self'", supabase, realtime, sentry)}`,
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
