import { z } from "zod";

/**
 * アプリに埋め込む公開の設定（秘密の値は入れない。アプリの中身は誰でも取り出せるため）。
 * 値は apps/mobile/.env の EXPO_PUBLIC_* から、ビルドの時に埋め込まれる。
 */
export type AppConfig = {
  supabaseUrl: string;
  supabasePublishableKey: string;
  /** 利用者向けAPI（Next.js）の URL。末尾の / は付けない */
  webUrl: string;
  /**
   * CAPTCHA（Cloudflare Turnstile）で確かめてからコードを送るか（設計判断 109）。
   * Supabase で CAPTCHA を有効にする前に、true にしたアプリを配る（開発中は false のまま）
   */
  captchaEnabled: boolean;
  /**
   * ログインの画面に「Googleアカウントで続ける」を出すか（設計判断 210）。
   * Supabase で Google のログインを設定し、戻り先に sakini://auth/callback を許可してから true にする
   */
  googleAuthEnabled: boolean;
  /**
   * ログインの画面に「LINEでログイン」を出すか（設計判断 212）。
   * Supabase にカスタムの連携（custom:line）を作り、LINE のチャネルを公開し、戻り先に sakini://auth/callback を
   * 許可してから true にする
   */
  lineAuthEnabled: boolean;
  /**
   * ログインの画面に「Xでログイン」を出すか（設計判断 213）。
   * X の開発者コンソールでアプリを作り、Supabase の X / Twitter (OAuth 2.0) を有効にし、戻り先に
   * sakini://auth/callback を許可してから true にする
   */
  xAuthEnabled: boolean;
  /**
   * ログインの画面に「Facebookでログイン」を出すか（設計判断 214）。
   * Meta の開発者のページでアプリを作って公開し、Supabase の Facebook を有効にし、戻り先に
   * sakini://auth/callback を許可してから true にする
   */
  facebookAuthEnabled: boolean;
  /**
   * ログインの画面に「Appleでサインイン」を出すか（設計判断 215）。
   * Apple Developer Program で Services ID と鍵を作り、Supabase の Apple を有効にし、戻り先に
   * sakini://auth/callback を許可してから true にする
   */
  appleAuthEnabled: boolean;
};

export type ConfigResult = { ok: true; config: AppConfig } | { ok: false; problems: string[] };

const NAMES = {
  supabaseUrl: "EXPO_PUBLIC_SUPABASE_URL",
  supabasePublishableKey: "EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY",
  webUrl: "EXPO_PUBLIC_WEB_URL",
} as const;

type RawConfig = Record<keyof typeof NAMES, string | undefined> & {
  /** EXPO_PUBLIC_CAPTCHA_ENABLED。"true" のときだけ確かめる */
  captchaEnabled?: string;
  /** EXPO_PUBLIC_AUTH_GOOGLE_ENABLED。"true" のときだけ Google のボタンを出す */
  googleAuthEnabled?: string;
  /** EXPO_PUBLIC_AUTH_LINE_ENABLED。"true" のときだけ LINE のボタンを出す */
  lineAuthEnabled?: string;
  /** EXPO_PUBLIC_AUTH_X_ENABLED。"true" のときだけ X のボタンを出す */
  xAuthEnabled?: string;
  /** EXPO_PUBLIC_AUTH_FACEBOOK_ENABLED。"true" のときだけ Facebook のボタンを出す */
  facebookAuthEnabled?: string;
  /** EXPO_PUBLIC_AUTH_APPLE_ENABLED。"true" のときだけ Apple のボタンを出す */
  appleAuthEnabled?: string;
};

export function parseConfig(raw: RawConfig, options: { requireHttps: boolean }): ConfigResult {
  // 公開するアプリでは HTTPS だけを許す（開発中は、同じ LAN の PC に http でつなぐ）
  const protocol = options.requireHttps ? /^https$/ : /^https?$/;
  const schema = z.object({
    supabaseUrl: z.url({ protocol }),
    supabasePublishableKey: z.string().trim().min(1),
    webUrl: z.url({ protocol }),
  });
  const result = schema.safeParse(raw);
  if (result.success) {
    return {
      ok: true,
      config: {
        ...result.data,
        webUrl: result.data.webUrl.replace(/\/+$/, ""),
        captchaEnabled: raw.captchaEnabled === "true",
        googleAuthEnabled: raw.googleAuthEnabled === "true",
        lineAuthEnabled: raw.lineAuthEnabled === "true",
        xAuthEnabled: raw.xAuthEnabled === "true",
        facebookAuthEnabled: raw.facebookAuthEnabled === "true",
        appleAuthEnabled: raw.appleAuthEnabled === "true",
      },
    };
  }
  const problems = [
    ...new Set(
      result.error.issues.map((issue) => {
        const key = issue.path[0] as keyof typeof NAMES;
        const name = NAMES[key];
        if (raw[key] === undefined || raw[key] === "") return `${name} が入っていません`;
        return key === "supabasePublishableKey"
          ? `${name} が空です`
          : `${name} は ${options.requireHttps ? "https" : "http か https"} の URL にしてください`;
      }),
    ),
  ];
  return { ok: false, problems };
}

/** アプリの設定。Expo は process.env.EXPO_PUBLIC_* をこの形のまま書いたときだけ、値を埋め込む */
export function readConfig(): ConfigResult {
  return parseConfig(
    {
      supabaseUrl: process.env.EXPO_PUBLIC_SUPABASE_URL,
      supabasePublishableKey: process.env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
      webUrl: process.env.EXPO_PUBLIC_WEB_URL,
      captchaEnabled: process.env.EXPO_PUBLIC_CAPTCHA_ENABLED,
      googleAuthEnabled: process.env.EXPO_PUBLIC_AUTH_GOOGLE_ENABLED,
      lineAuthEnabled: process.env.EXPO_PUBLIC_AUTH_LINE_ENABLED,
      xAuthEnabled: process.env.EXPO_PUBLIC_AUTH_X_ENABLED,
      facebookAuthEnabled: process.env.EXPO_PUBLIC_AUTH_FACEBOOK_ENABLED,
      appleAuthEnabled: process.env.EXPO_PUBLIC_AUTH_APPLE_ENABLED,
    },
    { requireHttps: !__DEV__ },
  );
}
