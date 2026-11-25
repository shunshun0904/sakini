// Metro（アプリのバンドル）の設定。Expo の既定に、Sentry のソースマップの Debug ID を足す
// （アプリのエラーの場所を、元のソースで見られるようにする。設計判断 93）
const { getSentryExpoConfig } = require("@sentry/react-native/metro");

module.exports = getSentryExpoConfig(__dirname, {
  // 操作の録画とフィードバックの部品（Web 用）は入れない。設定はコードの sentry.ts だけで決める
  includeWebReplay: false,
  includeWebFeedback: false,
  optionsFile: false,
});
