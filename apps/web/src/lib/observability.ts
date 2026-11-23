import type { Breadcrumb, ErrorEvent } from "@sentry/nextjs";

/**
 * Sentry（エラー監視）の設定。サーバー・ブラウザで共通。
 * NEXT_PUBLIC_SENTRY_DSN がなければ送らない（ローカルとテストでは送らない）。
 * マッチングアプリなので、本文・Cookie・トークン・利用者の情報は送らない。
 */
const dsn = process.env.NEXT_PUBLIC_SENTRY_DSN || undefined;

/** URL の問い合わせ部分（署名付きURLのトークンなど）を消す */
export function stripQuery(url: string): string {
  const index = url.indexOf("?");
  return index < 0 ? url : url.slice(0, index);
}

/** 記録の道筋（パンくず）から、URL の問い合わせ部分を消す */
export function scrubBreadcrumb(breadcrumb: Breadcrumb): Breadcrumb {
  if (!breadcrumb.data) return breadcrumb;
  const data: Record<string, unknown> = { ...breadcrumb.data };
  for (const key of ["url", "to", "from"]) {
    const value = data[key];
    if (typeof value === "string") data[key] = stripQuery(value);
  }
  return { ...breadcrumb, data };
}

/** 送る前に、個人情報になりうるものを消す */
export function scrubEvent(event: ErrorEvent): ErrorEvent {
  delete event.user;
  if (event.request) {
    delete event.request.cookies;
    delete event.request.data;
    delete event.request.query_string;
    if (event.request.url) event.request.url = stripQuery(event.request.url);
    const userAgent = event.request.headers?.["user-agent"];
    event.request.headers = userAgent ? { "user-agent": userAgent } : {};
  }
  if (event.breadcrumbs) event.breadcrumbs = event.breadcrumbs.map(scrubBreadcrumb);
  return event;
}

export const sentryOptions = {
  dsn,
  enabled: Boolean(dsn),
  environment:
    process.env.NEXT_PUBLIC_SENTRY_ENVIRONMENT ||
    (process.env.NODE_ENV === "production" ? "production" : "development"),
  sendDefaultPii: false,
  // まずはエラーだけを送る（処理時間の計測は送らない）
  tracesSampleRate: 0,
  beforeSend: scrubEvent,
  beforeBreadcrumb: scrubBreadcrumb,
};
