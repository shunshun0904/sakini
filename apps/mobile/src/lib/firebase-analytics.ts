import {
  getAnalytics,
  logEvent,
  logScreenView,
  setAnalyticsCollectionEnabled,
} from "@react-native-firebase/analytics";
import Constants from "expo-constants";
import { shouldCollectAnalytics, type AnalyticsClient } from "./analytics";

/**
 * Google アナリティクス for Firebase につなぐ（設計判断 134）。決まりは analytics.ts。
 * Firebase の設定ファイルを入れたビルドで、開発用でないときだけ、収集を始めて画面を送る client を返す。
 * 開発用のビルドでは、前に始めた収集も止める。設定ファイルのないビルドと Expo Go（ネイティブのモジュールがない）では、
 * Firebase に触らずに null を返す（読み込むだけではネイティブのモジュールを使わない）
 */
export function startAnalytics(
  extra: unknown = Constants.expoConfig?.extra,
  dev: boolean = __DEV__,
): AnalyticsClient | null {
  const configured = shouldCollectAnalytics(extra, false);
  if (!configured) return null;
  try {
    const analytics = getAnalytics();
    const client: AnalyticsClient = {
      setCollectionEnabled: (enabled) => setAnalyticsCollectionEnabled(analytics, enabled),
      logScreenView: (name) => logScreenView(analytics, { screen_name: name, screen_class: name }),
      // Web の GA4 と同じイベントの名前と値（設計判断 136）
      logQuestionnaireQuestion: async (questionNumber, stepId) =>
        logEvent(analytics, "questionnaire_question", {
          question_number: questionNumber,
          questionnaire_step: stepId,
        }),
    };
    const collect = shouldCollectAnalytics(extra, dev);
    client.setCollectionEnabled(collect).catch(() => undefined);
    return collect ? client : null;
  } catch {
    // Firebase が始まっていない（設定ファイルが読めなかったなど）。計測しないだけで、アプリは止めない
    return null;
  }
}
