import * as Sentry from "@sentry/nextjs";
import { z } from "zod";
import { sentryOptions } from "@/lib/observability";

/**
 * 画面の zod に、速くするための eval（new Function）を使わせない。CSP（設計判断 67）は eval を止めるので、
 * zod が使えるかを試すだけで、ブラウザが違反として知らせてしまう（zod 自体は eval なしでも動く）
 */
z.config({ jitless: true });

/** ブラウザのエラー監視（Sentry）。DSN がなければ何もしない */
Sentry.init(sentryOptions);
