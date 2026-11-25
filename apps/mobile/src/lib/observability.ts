import type { Breadcrumb, ErrorEvent, ReactNativeOptions } from "@sentry/react-native";
import { redactDeep, redactText } from "@sakini/shared";

/**
 * アプリのエラー監視（Sentry）の設定（設計判断 93）。Web（apps/web/src/lib/observability.ts）とそろえる。
 * EXPO_PUBLIC_SENTRY_DSN がなければ送らない（開発中・テストでは送らない）。
 * マッチングアプリなので、本文・トークン・利用者の情報・メールアドレス・画面の写しは送らない（設計判断 84）。
 * ここは型だけを読み込む（テストでネイティブの SDK を読み込まないため。初期化は sentry.ts）
 */

/** URL の問い合わせ部分（Supabase の絞り込み・署名付きURLのトークンなど）を消す */
export function stripQuery(url: string): string {
  const index = url.indexOf("?");
  return index < 0 ? url : url.slice(0, index);
}

/**
 * 記録の道筋（パンくず）から、URL の問い合わせ部分を消す。
 * console のパンくずは引数（エラーの中身など）を落とし、文のメールアドレスなどを伏せる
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
  delete event.server_name;
  // 端末の名前（「〇〇の iPhone」のように、持ち主の名前のことがある）は送らない。機種と OS の版は残す
  const device = event.contexts?.device;
  if (device && "name" in device) {
    const rest = { ...device };
    delete rest.name;
    event.contexts = { ...event.contexts, device: rest };
  }
  if (event.request) {
    delete event.request.cookies;
    delete event.request.data;
    delete event.request.query_string;
    delete event.request.headers;
    if (event.request.url) event.request.url = stripQuery(event.request.url);
  }
  if (event.breadcrumbs) event.breadcrumbs = event.breadcrumbs.map(scrubBreadcrumb);
  // 例外の文・メッセージ・追加の情報に載ったメールアドレスや DB の行の中身を伏せる
  if (event.message) event.message = redactText(event.message);
  if (event.exception) event.exception = redactDeep(event.exception);
  if (event.extra) event.extra = redactDeep(event.extra);
  return event;
}

export function sentryOptions({
  dsn,
  environment,
  dev,
}: {
  dsn: string | undefined;
  environment: string | undefined;
  /** 開発用のビルド（__DEV__） */
  dev: boolean;
}): ReactNativeOptions {
  const value = dsn?.trim() || undefined;
  return {
    dsn: value,
    enabled: Boolean(value),
    environment: environment?.trim() || (dev ? "development" : "production"),
    sendDefaultPii: false,
    // 画面の写しと、画面の部品の並びは送らない（メッセージやお相手の名前が写るため）
    attachScreenshot: false,
    attachViewHierarchy: false,
    // まずはエラーだけを送る（処理時間の計測と、操作の録画は送らない）
    tracesSampleRate: 0,
    replaysSessionSampleRate: 0,
    replaysOnErrorSampleRate: 0,
    beforeSend: scrubEvent,
    beforeBreadcrumb: scrubBreadcrumb,
  };
}
