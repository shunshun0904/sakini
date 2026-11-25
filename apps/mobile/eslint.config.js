// ESLint（Expo の推奨設定）
const { defineConfig } = require("eslint/config");
const expoConfig = require("eslint-config-expo/flat");

// ストアの決まり（設計判断 70）：アプリから、ストアの課金以外の支払い（Stripe）へ導かない。
// Web の画面を開くのは src/lib/web.ts の openWebPage（規約・プライバシーポリシー・運営者情報・お問い合わせ・安全への取り組み・アカウントの削除）だけ
const STORE_POLICY = "アプリから支払いへ行き着く Web を開かない（設計判断 70）";

const WEB_BROWSER_IMPORT = {
  name: "expo-web-browser",
  message: `Web の画面は src/lib/web.ts の openWebPage で開く。${STORE_POLICY}`,
};
const WEBVIEW_IMPORT = {
  name: "react-native-webview",
  message: `WebView は src/components/captcha.tsx（CAPTCHA の確認の画面だけを開く）でだけ使う。${STORE_POLICY}`,
};

module.exports = defineConfig([
  expoConfig,
  {
    ignores: ["dist/*", ".expo/*", "expo-env.d.ts"],
  },
  // Web を開く部品は、決めたファイルだけが読み込める。
  // expo-web-browser は web.ts（openWebPage）と、それを確かめるテストだけ。
  // react-native-webview は CAPTCHA（Turnstile）の確認の画面だけを開く captcha.tsx と、そのテストだけ（設計判断 109）
  {
    files: ["src/**/*.{ts,tsx}"],
    rules: {
      "no-restricted-imports": ["error", { paths: [WEB_BROWSER_IMPORT, WEBVIEW_IMPORT] }],
    },
  },
  {
    files: ["src/lib/web.ts", "src/lib/web.test.ts"],
    rules: { "no-restricted-imports": ["error", { paths: [WEBVIEW_IMPORT] }] },
  },
  {
    files: ["src/components/captcha.tsx", "src/components/captcha.test.tsx"],
    rules: { "no-restricted-imports": ["error", { paths: [WEB_BROWSER_IMPORT] }] },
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
