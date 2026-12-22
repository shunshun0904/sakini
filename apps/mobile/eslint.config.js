// ESLint（Expo の推奨設定）
const { defineConfig } = require("eslint/config");
const expoConfig = require("eslint-config-expo/flat");

// ストアの決まり（設計判断 70）：アプリから、ストアの課金以外の支払い（Stripe）へ導かない。
// Web の画面を開くのは src/lib/web.ts の openWebPage（規約・プライバシーポリシー・運営者情報・お問い合わせ・安全への取り組み・アカウントの削除・ヘルプ）と openHelpPage だけ。
// Google・LINE でのログイン（src/lib/oauth-sign-in.ts。設計判断 210・212）は、Supabase のログインの入口と Google・LINE の画面だけを開く
const STORE_POLICY = "アプリから支払いへ行き着く Web を開かない（設計判断 70）";

const WEB_BROWSER_IMPORT = {
  name: "expo-web-browser",
  message: `Web の画面は src/lib/web.ts の openWebPage で開く。${STORE_POLICY}`,
};
const WEBVIEW_IMPORT = {
  name: "react-native-webview",
  message: `WebView は src/components/captcha.tsx（CAPTCHA の確認の画面だけを開く）でだけ使う。${STORE_POLICY}`,
};

// 文字は src/components/text.tsx の Text を使う（色を決めない React Native の文字は黒になり、
// ダークモードで読めなくなるため。設計判断 116）
const NATIVE_TEXT_IMPORT = {
  name: "react-native",
  importNames: ["Text"],
  message:
    "文字は src/components/text.tsx の Text を使う（ダークモードでも読める色になる。設計判断 116）",
};

module.exports = defineConfig([
  expoConfig,
  {
    ignores: ["dist/*", ".expo/*", "expo-env.d.ts"],
  },
  // 手元と CI で動かす Node.js のスクリプト（ネイティブの部分の見張り。設計判断 200）と、そのテスト
  {
    files: ["scripts/**/*.js"],
    languageOptions: {
      sourceType: "commonjs",
      globals: { __dirname: "readonly", console: "readonly", process: "readonly" },
    },
  },
  {
    files: ["scripts/**/*.test.js"],
    languageOptions: { globals: { describe: "readonly", expect: "readonly", it: "readonly" } },
  },
  // Web を開く部品は、決めたファイルだけが読み込める。
  // expo-web-browser は web.ts（openWebPage）と oauth-sign-in.ts（Google・LINE でのログイン）と、それらを確かめるテストだけ。
  // react-native-webview は CAPTCHA（Turnstile）の確認の画面だけを開く captcha.tsx と、そのテストだけ（設計判断 109）
  {
    files: ["src/**/*.{ts,tsx}"],
    rules: {
      "no-restricted-imports": [
        "error",
        { paths: [WEB_BROWSER_IMPORT, WEBVIEW_IMPORT, NATIVE_TEXT_IMPORT] },
      ],
    },
  },
  {
    files: [
      "src/lib/web.ts",
      "src/lib/web.test.ts",
      "src/lib/oauth-sign-in.ts",
      "src/lib/oauth-sign-in.test.ts",
    ],
    rules: { "no-restricted-imports": ["error", { paths: [WEBVIEW_IMPORT, NATIVE_TEXT_IMPORT] }] },
  },
  {
    files: ["src/components/captcha.tsx", "src/components/captcha.test.tsx"],
    rules: {
      "no-restricted-imports": ["error", { paths: [WEB_BROWSER_IMPORT, NATIVE_TEXT_IMPORT] }],
    },
  },
  {
    files: ["src/components/text.tsx"],
    rules: { "no-restricted-imports": ["error", { paths: [WEB_BROWSER_IMPORT, WEBVIEW_IMPORT] }] },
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
