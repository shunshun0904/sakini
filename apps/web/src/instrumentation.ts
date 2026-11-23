import * as Sentry from "@sentry/nextjs";
import { sentryOptions } from "@/lib/observability";

/** サーバーのエラー監視（Sentry）。DSN がなければ何もしない */
export function register() {
  Sentry.init(sentryOptions);
}

/** サーバーで起きたエラー（ページの描画・Route Handler・Server Action）を Sentry に送る */
export const onRequestError = Sentry.captureRequestError;
