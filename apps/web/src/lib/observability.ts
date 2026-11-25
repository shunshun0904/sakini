import type { Breadcrumb, ErrorEvent } from "@sentry/nextjs";
import { redactDeep, redactText } from "@sakini/shared";

/**
 * Sentry（エラー監視）の設定。サーバー・ブラウザで共通。
 * NEXT_PUBLIC_SENTRY_DSN がなければ送らない（ローカルとテストでは送らない）。
 * マッチングアプリなので、本文・Cookie・トークン・利用者の情報・メールアドレスは送らない（設計判断 84）。
 */
const dsn = process.env.NEXT_PUBLIC_SENTRY_DSN || undefined;

/** URL の問い合わせ部分（署名付きURLのトークンなど）を消す */
export function stripQuery(url: string): string {
  const index = url.indexOf("?");
  return index < 0 ? url : url.slice(0, index);
}

/**
 * 記録の道筋（パンくず）から、URL の問い合わせ部分を消す。
 * console のパンくずは引数（エラーの中身など）を落とし、文のメールアドレスなどを伏せる（設計判断 84）
 */
export function scrubBreadcrumb(breadcrumb: Breadcrumb): Breadcrumb {
  if (breadcrumb.category === "console") {
    const scrubbed: Breadcrumb = { ...breadcrumb };
    delete scrubbed.data;
    if (scrubbed.message) scrubbed.message = redactText(scrubbed.message);
    return scrubbed;
  }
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
  // 例外の文・メッセージ・追加の情報に載ったメールアドレスや DB の行の中身を伏せる
  if (event.message) event.message = redactText(event.message);
  if (event.exception) event.exception = redactDeep(event.exception);
  if (event.extra) event.extra = redactDeep(event.extra);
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
