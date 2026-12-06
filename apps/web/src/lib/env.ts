/**
 * 環境変数。ブラウザに渡すのは NEXT_PUBLIC_ で始まるものだけ。
 * NEXT_PUBLIC_* はビルド時に埋め込まれるため、process.env.X の形で直接参照する。
 */
import { measurementIdOf } from "./analytics";
import { androidPackageOf } from "./app-download";

function required(name: string, value: string | undefined): string {
  if (!value) {
    throw new Error(`環境変数 ${name} が設定されていません（apps/web/.env.example を参照）`);
  }
  return value;
}

export const publicEnv = {
  get supabaseUrl(): string {
    return required("NEXT_PUBLIC_SUPABASE_URL", process.env.NEXT_PUBLIC_SUPABASE_URL);
  },
  get supabasePublishableKey(): string {
    return required(
      "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY",
      process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
    );
  },
  get siteUrl(): string {
    return (process.env.NEXT_PUBLIC_SITE_URL ?? "http://localhost:3000").replace(/\/$/, "");
  },
  get googleAuthEnabled(): boolean {
    return process.env.NEXT_PUBLIC_AUTH_GOOGLE_ENABLED === "true";
  },
  /**
   * ログインの画面に「LINEでログイン」を出すか（設計判断 212）。Supabase に LINE のカスタムの連携（custom:line）を作り、
   * LINE のチャネルを公開してから "true" にする（docs/deployment.md）
   */
  get lineAuthEnabled(): boolean {
    return process.env.NEXT_PUBLIC_AUTH_LINE_ENABLED === "true";
  },
  /**
   * ログインの画面に「Xでログイン」を出すか（設計判断 213）。X の開発者コンソールでアプリを作り、Supabase の
   * X / Twitter (OAuth 2.0) を有効にしてから "true" にする（docs/deployment.md）
   */
  get xAuthEnabled(): boolean {
    return process.env.NEXT_PUBLIC_AUTH_X_ENABLED === "true";
  },
  /**
   * ログインの画面に「Facebookでログイン」を出すか（設計判断 214）。Meta の開発者のページでアプリを作って公開し、
   * Supabase の Facebook を有効にしてから "true" にする（docs/deployment.md）
   */
  get facebookAuthEnabled(): boolean {
    return process.env.NEXT_PUBLIC_AUTH_FACEBOOK_ENABLED === "true";
  },
  /**
   * ログインの画面に「Appleでサインイン」を出すか（設計判断 215）。Apple Developer Program で Services ID と鍵を作り、
   * Supabase の Apple を有効にしてから "true" にする（docs/deployment.md）
   */
  get appleAuthEnabled(): boolean {
    return process.env.NEXT_PUBLIC_AUTH_APPLE_ENABLED === "true";
  },
  /**
   * CAPTCHA（Cloudflare Turnstile）のサイトキー（公開してよい値。設計判断 109）。空なら確認の部品を出さない。
   * Supabase で CAPTCHA を有効にするのは、これを入れてデプロイしたあと
   */
  get turnstileSiteKey(): string {
    return (process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY ?? "").trim();
  },
  /**
   * Google アナリティクス（GA4）の測定 ID（公開してよい値。設計判断 121）。空なら読み込まず、CSP にも送り先を足さない。
   * 画面に埋め込むので、G- で始まる英数字のほかは空として扱う
   */
  get gaMeasurementId(): string {
    return measurementIdOf(process.env.NEXT_PUBLIC_GA_MEASUREMENT_ID);
  },
  /**
   * Google Play で公開した Android アプリのパッケージ名（公開してよい値。設計判断 127）。空なら、Web に
   * Google Play への入手の案内を出さない。アプリを公開してから入れる
   */
  get googlePlayPackage(): string {
    return androidPackageOf(process.env.NEXT_PUBLIC_GOOGLE_PLAY_PACKAGE);
  },
  /**
   * アプリ（Android）で Google アナリティクス for Firebase を使っているか（設計判断 134）。"true" のときだけ、
   * プライバシーポリシーの外部送信（8.）に、アプリから送る内容を書く。Firebase の設定ファイルを入れたアプリを
   * 配る前に入れる（アプリの設定は apps/mobile/app.config.ts の GOOGLE_SERVICES_JSON）
   */
  get appAnalyticsEnabled(): boolean {
    return process.env.NEXT_PUBLIC_APP_ANALYTICS_ENABLED === "true";
  },
};
