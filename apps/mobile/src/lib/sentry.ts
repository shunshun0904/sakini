import * as Sentry from "@sentry/react-native";
import { sentryOptions } from "./observability";

/**
 * アプリのエラー監視（Sentry）を始める（設計判断 93）。EXPO_PUBLIC_SENTRY_DSN がなければ何も送らない。
 * Expo は process.env.EXPO_PUBLIC_* をこの形のまま書いたときだけ、値を埋め込む
 */
export function initSentry(): void {
  Sentry.init(
    sentryOptions({
      dsn: process.env.EXPO_PUBLIC_SENTRY_DSN,
      environment: process.env.EXPO_PUBLIC_SENTRY_ENVIRONMENT,
      dev: __DEV__,
    }),
  );
}

/** 画面のいちばん外側を包み、表示中のエラーも Sentry に送る */
export const withErrorMonitoring = Sentry.wrap;
