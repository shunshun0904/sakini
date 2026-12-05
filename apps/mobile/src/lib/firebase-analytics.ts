import {
  getAnalytics,
  logEvent,
  logScreenView,
  setAnalyticsCollectionEnabled,
} from "@react-native-firebase/analytics";
import Constants, { ExecutionEnvironment } from "expo-constants";
import { Platform } from "react-native";
import { canUseFirebase, type AnalyticsClient } from "./analytics";

type StartOptions = {
  /** 端末の種類（Platform.OS） */
  platform?: string;
  /** Expo Go で動いているか（ネイティブのモジュールがない） */
  inExpoGo?: boolean;
  /** 開発用のビルドか（__DEV__） */
  dev?: boolean;
};

/**
 * Google アナリティクス for Firebase につなぐ（設計判断 134・200）。決まりは analytics.ts。
 * Firebase の設定ファイルを入れたビルド（Firebase が始まっている）で、開発用でないときだけ、収集を始めて画面を送る
 * client を返す。開発用のビルドでは、前に始めた収集も止める。設定ファイルのないビルドでは Firebase が始まっておらず
 * getAnalytics が投げるので、null を返す。Expo Go と Web では、Firebase に触らずに null を返す
 * （読み込むだけではネイティブのモジュールを使わない）
 */
export function startAnalytics({
  platform = Platform.OS,
  inExpoGo = Constants.executionEnvironment === ExecutionEnvironment.StoreClient,
  dev = __DEV__,
}: StartOptions = {}): AnalyticsClient | null {
  if (!canUseFirebase(platform, inExpoGo)) return null;
  try {
    // 設定ファイルのないビルドでは、ここで「No Firebase App '[DEFAULT]' has been created」が投げられる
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
    client.setCollectionEnabled(!dev).catch(() => undefined);
    return dev ? null : client;
  } catch {
    // Firebase が始まっていない（設定ファイルのないビルドなど）。計測しないだけで、アプリは止めない
    return null;
  }
}
