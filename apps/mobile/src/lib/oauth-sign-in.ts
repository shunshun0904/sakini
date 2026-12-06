import {
  OAUTH_LOGIN_PROVIDERS,
  OAUTH_PROVIDER_ID,
  OAUTH_QUERY_PARAMS,
  isOAuthCancel,
  type OAuthLoginProvider,
} from "@sakini/shared";
import * as Crypto from "expo-crypto";
import * as Linking from "expo-linking";
import * as WebBrowser from "expo-web-browser";
import { Platform } from "react-native";
import { z } from "zod";
import { OAUTH_CALLBACK_PATH } from "./app-links";
import { bytesToBase64Url } from "./base64";
import type { AppConfig } from "./env";
import type { AppSupabase } from "./supabase";

/**
 * ほかのサービスのアカウント（Google・LINE・X・Facebook・Apple）でのログイン（設計判断 210・212・213・214・215）。
 *
 * 1. PKCE の鍵（code_verifier）を端末の安全な乱数で作り、その SHA-256（code_challenge）だけを Supabase に渡す
 * 2. アプリの中のブラウザ（iOS は ASWebAuthenticationSession、Android は Custom Tabs）で、Supabase のログインの入口
 *    （/auth/v1/authorize?provider=google、LINE は custom:line、X は x、Facebook は facebook、Apple は apple）を開く。
 *    相手の画面でログインすると、Supabase が sakini://auth/callback?code=… へ戻す（戻り先は Supabase の許可リストに
 *    入れておく。docs/deployment.md）。Apple は結果を Supabase へフォームで送る（form_post）が、Supabase からアプリへは
 *    ほかと同じ形で戻る
 * 3. 戻ってきた code と、端末のメモリにだけ置いた code_verifier を Supabase に送り、ログインの鍵に替える
 * 4. 受け取った鍵を Supabase のクライアントに渡す（ログインした状態になり、画面は onAuthStateChange で進む）
 *
 * supabase-js の signInWithOAuth を使わない理由：アプリの実行環境には Web の crypto（getRandomValues・subtle）がないため、
 * supabase-js の PKCE は Math.random の鍵と、ハッシュしない形（plain）に落ちる。戻りのリンク（sakini://）はほかのアプリにも
 * 受け取られうるので、鍵は端末の安全な乱数で作り、SHA-256 にする（RFC 7636・RFC 8252）。code を盗まれても、鍵がなければ使えない。
 *
 * 開くのは Supabase のログインの入口と、その先の Google・LINE・X・Facebook・Apple の画面だけ（Web の画面は開かない。設計判断 70）。
 * ブラウザにいる間にアプリが終了させられたときは、戻ってもログインは続かない（鍵がメモリにしかないため）。もう一度押してもらう
 */

export type OAuthSignInFailure =
  /** 鍵を作れなかった・ブラウザを開けなかった */
  | "start"
  /** Supabase か相手が、エラーを付けて戻した（利用停止・戻り先の許可がない・ログインの設定が無効など） */
  | "callback"
  /** 戻ってきた code を、ログインの鍵に替えられなかった（期限切れ・通信の失敗） */
  | "exchange"
  /** 受け取った鍵を、Supabase のクライアントに渡せなかった */
  | "session";

export type OAuthSignInResult =
  | { status: "signed-in" }
  /** 利用者がブラウザを閉じた・相手の画面でキャンセルした（何も知らせない） */
  | { status: "cancelled" }
  | { status: "failed"; reason: OAuthSignInFailure };

/**
 * ログインの画面に出す、ほかのサービスのアカウントでのログインのボタン（出す順。設計判断 210・212・213・214・215）。
 * - 設定（EXPO_PUBLIC_AUTH_LINE_ENABLED・EXPO_PUBLIC_AUTH_APPLE_ENABLED・EXPO_PUBLIC_AUTH_GOOGLE_ENABLED・
 *   EXPO_PUBLIC_AUTH_X_ENABLED・EXPO_PUBLIC_AUTH_FACEBOOK_ENABLED）が "true" のものだけ。Supabase と相手の設定が
 *   済んでから有効にする
 * - いまは Android だけ。iOS は App Store の審査ガイドライン 4.8 により、メールアドレスを隠せるなどの条件を満たす
 *   ログイン（Apple でサインインなど）も並べる必要がある。iOS の Apple でサインインは、ブラウザではなく端末の仕組み
 *   （ネイティブ）で作ってから出す（docs/architecture.md の「まだ決まっていないこと」）
 */
export function oauthSignInProviders(
  config: Pick<
    AppConfig,
    | "lineAuthEnabled"
    | "appleAuthEnabled"
    | "googleAuthEnabled"
    | "xAuthEnabled"
    | "facebookAuthEnabled"
  >,
  platform: string = Platform.OS,
): OAuthLoginProvider[] {
  if (platform !== "android") return [];
  const enabled: Record<OAuthLoginProvider, boolean> = {
    line: config.lineAuthEnabled,
    apple: config.appleAuthEnabled,
    google: config.googleAuthEnabled,
    x: config.xAuthEnabled,
    facebook: config.facebookAuthEnabled,
  };
  return OAUTH_LOGIN_PROVIDERS.filter((provider) => enabled[provider]);
}

/** Google・LINE・X・Facebook・Apple から戻ってくるアプリの URL（ビルドしたアプリでは sakini://auth/callback。Expo Go は exp://…/--/auth/callback） */
export function oauthRedirectUrl(): string {
  return Linking.createURL(OAUTH_CALLBACK_PATH);
}

/** PKCE の鍵の組（RFC 7636）。verifier は端末のメモリにだけ置き、challenge だけを Supabase に渡す */
export async function createPkcePair(): Promise<{ verifier: string; challenge: string }> {
  // 32バイト（256ビット）の安全な乱数を Base64URL にすると43文字（RFC 7636 と Supabase が受け付ける 43〜128文字）
  const verifier = bytesToBase64Url(Crypto.getRandomBytes(32));
  const digest = await Crypto.digest(
    Crypto.CryptoDigestAlgorithm.SHA256,
    Uint8Array.from(verifier, (char) => char.charCodeAt(0)),
  );
  return { verifier, challenge: bytesToBase64Url(new Uint8Array(digest)) };
}

function authBase(supabaseUrl: string): string {
  return `${supabaseUrl.replace(/\/+$/, "")}/auth/v1`;
}

/** Supabase のログインの入口の URL（Google はアカウントを毎回選んでもらう。Web と同じ） */
export function oauthAuthorizeUrl(
  supabaseUrl: string,
  provider: OAuthLoginProvider,
  redirectTo: string,
  codeChallenge: string,
): string {
  const params = new URLSearchParams({
    provider: OAUTH_PROVIDER_ID[provider],
    redirect_to: redirectTo,
    code_challenge: codeChallenge,
    code_challenge_method: "s256",
    ...OAUTH_QUERY_PARAMS[provider],
  });
  return `${authBase(supabaseUrl)}/authorize?${params.toString()}`;
}

/**
 * 戻ってきた URL から、code とエラーを読む。code はクエリだけから読む。
 * エラーは、Supabase がクエリとフラグメント（# の後ろ）の両方に付ける
 */
export function readOAuthCallback(url: string): {
  code: string | null;
  error: string | null;
  errorCode: string | null;
} {
  const hashAt = url.indexOf("#");
  const beforeHash = hashAt >= 0 ? url.slice(0, hashAt) : url;
  const queryAt = beforeHash.indexOf("?");
  const query = new URLSearchParams(queryAt >= 0 ? beforeHash.slice(queryAt + 1) : "");
  const fragment = new URLSearchParams(hashAt >= 0 ? url.slice(hashAt + 1) : "");
  const read = (name: string) => query.get(name) || fragment.get(name) || null;
  return { code: query.get("code") || null, error: read("error"), errorCode: read("error_code") };
}

const tokenResponseSchema = z.object({
  access_token: z.string().min(1),
  refresh_token: z.string().min(1),
});

/** 戻ってきた code と鍵（verifier）を、Supabase でログインの鍵に替える（POST /auth/v1/token?grant_type=pkce） */
async function exchangeCode(
  config: Pick<AppConfig, "supabaseUrl" | "supabasePublishableKey">,
  code: string,
  verifier: string,
): Promise<z.infer<typeof tokenResponseSchema> | null> {
  try {
    const response = await fetch(`${authBase(config.supabaseUrl)}/token?grant_type=pkce`, {
      method: "POST",
      // 新しい形の鍵（sb_publishable_…）は apikey だけに入れる（Authorization には入れない）
      headers: { apikey: config.supabasePublishableKey, "Content-Type": "application/json" },
      body: JSON.stringify({ auth_code: code, code_verifier: verifier }),
    });
    if (!response.ok) return null;
    const parsed = tokenResponseSchema.safeParse(await response.json());
    if (!parsed.success) return null;
    return { access_token: parsed.data.access_token, refresh_token: parsed.data.refresh_token };
  } catch {
    return null;
  }
}

/** Google・LINE・X・Facebook・Apple でログインする。ログインできたら、Supabase のクライアントがログインした状態になる */
export async function signInWithOAuthProvider(
  supabase: AppSupabase,
  config: Pick<AppConfig, "supabaseUrl" | "supabasePublishableKey">,
  provider: OAuthLoginProvider,
): Promise<OAuthSignInResult> {
  let result: WebBrowser.WebBrowserAuthSessionResult;
  let verifier: string;
  try {
    const redirectTo = oauthRedirectUrl();
    const pkce = await createPkcePair();
    verifier = pkce.verifier;
    result = await WebBrowser.openAuthSessionAsync(
      oauthAuthorizeUrl(config.supabaseUrl, provider, redirectTo, pkce.challenge),
      redirectTo,
    );
  } catch {
    return { status: "failed", reason: "start" };
  }
  if (result.type !== "success") return { status: "cancelled" };

  const callback = readOAuthCallback(result.url);
  if (callback.error) {
    // 相手の画面でキャンセルすると access_denied（Apple は user_cancelled_authorize）だけが付く。利用停止などは error_code も付く
    if (isOAuthCancel(callback.error, callback.errorCode)) return { status: "cancelled" };
    return { status: "failed", reason: "callback" };
  }
  if (!callback.code) return { status: "failed", reason: "callback" };

  const tokens = await exchangeCode(config, callback.code, verifier);
  if (!tokens) return { status: "failed", reason: "exchange" };
  try {
    const { error } = await supabase.auth.setSession(tokens);
    if (error) return { status: "failed", reason: "session" };
  } catch {
    return { status: "failed", reason: "session" };
  }
  return { status: "signed-in" };
}
