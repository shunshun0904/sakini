/**
 * 環境変数。ブラウザに渡すのは NEXT_PUBLIC_ で始まるものだけ。
 * NEXT_PUBLIC_* はビルド時に埋め込まれるため、process.env.X の形で直接参照する。
 */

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
   * CAPTCHA（Cloudflare Turnstile）のサイトキー（公開してよい値。設計判断 109）。空なら確認の部品を出さない。
   * Supabase で CAPTCHA を有効にするのは、これを入れてデプロイしたあと
   */
  get turnstileSiteKey(): string {
    return (process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY ?? "").trim();
  },
};
