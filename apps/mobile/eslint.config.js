// ESLint（Expo の推奨設定）
const { defineConfig } = require("eslint/config");
const expoConfig = require("eslint-config-expo/flat");

// ストアの決まり（設計判断 70）：アプリから、ストアの課金以外の支払い（Stripe）へ導かない。
// Web の画面を開くのは src/lib/web.ts の openWebPage（規約・プライバシーポリシー・運営者情報・お問い合わせ・安全への取り組み・アカウントの削除）だけ
const STORE_POLICY = "アプリから支払いへ行き着く Web を開かない（設計判断 70）";

module.exports = defineConfig([
  expoConfig,
  {
    ignores: ["dist/*", ".expo/*", "expo-env.d.ts"],
  },
  {
    files: ["src/**/*.{ts,tsx}"],
    // web.ts と、それを確かめるテスト（expo-web-browser を偽物に差し替える）だけが読み込める
    ignores: ["src/lib/web.ts", "src/lib/web.test.ts"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          paths: [
            {
              name: "expo-web-browser",
              message: `Web の画面は src/lib/web.ts の openWebPage で開く。${STORE_POLICY}`,
            },
          ],
        },
      ],
    },
  },
  {
    files: ["src/**/*.{ts,tsx}"],
    rules: {
      "no-restricted-properties": [
        "error",
        {
          object: "Linking",
          property: "openURL",
          message: `外のブラウザで開かない。${STORE_POLICY}`,
        },
        { object: "PATHS", property: "pricing", message: `料金プランは開かない。${STORE_POLICY}` },
        {
          object: "PATHS",
          property: "commerce",
          message: `特定商取引法の表記（料金プランへのリンクがある）は開かない。${STORE_POLICY}`,
        },
        {
          object: "PATHS",
          property: "mypage",
          message: `Web のマイページ（有料会員の申し込みがある）は開かない。${STORE_POLICY}`,
        },
      ],
    },
  },
]);
