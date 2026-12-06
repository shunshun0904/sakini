import { OAUTH_LOGIN_PROVIDERS, type OAuthLoginProvider } from "@sakini/shared";
import { publicEnv } from "@/lib/env";

/**
 * 設定で有効にした、ほかのサービスのアカウントでのログイン（出す順。設計判断 210・212・213・214・215）。
 * ログインの画面のボタンと、前回のログインの案内・注意（いま使えない方法は出さない。設計判断 216）に使う
 */
export function enabledOAuthProviders(): OAuthLoginProvider[] {
  const enabled: Record<OAuthLoginProvider, boolean> = {
    line: publicEnv.lineAuthEnabled,
    apple: publicEnv.appleAuthEnabled,
    google: publicEnv.googleAuthEnabled,
    x: publicEnv.xAuthEnabled,
    facebook: publicEnv.facebookAuthEnabled,
  };
  return OAUTH_LOGIN_PROVIDERS.filter((provider) => enabled[provider]);
}
