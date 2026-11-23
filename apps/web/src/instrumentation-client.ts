import * as Sentry from "@sentry/nextjs";
import { sentryOptions } from "@/lib/observability";

/** ブラウザのエラー監視（Sentry）。DSN がなければ何もしない */
Sentry.init(sentryOptions);
