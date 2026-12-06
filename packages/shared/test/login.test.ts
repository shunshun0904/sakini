import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  APPLE_LOGIN_TEXT,
  FACEBOOK_LOGIN_TEXT,
  GOOGLE_LOGIN_TEXT,
  LINE_LOGIN_TEXT,
  LOGIN_CODE_DIGITS,
  LOGIN_CODE_MAX_LENGTH,
  LOGIN_TEXT,
  OAUTH_LOGIN_PROVIDERS,
  OAUTH_LOGIN_TEXT,
  OAUTH_PROVIDER_ID,
  OAUTH_QUERY_PARAMS,
  X_LOGIN_TEXT,
  isLoginCodeFormat,
  isOAuthCancel,
  isOAuthLoginProvider,
  verifyCodeErrorText,
} from "../src/login";

describe("確認コード（設計判断 183）", () => {
  it("8桁の数字を受け付け、変える前の6桁のコードも入れられる（Supabase で選べる6〜10桁）", () => {
    expect(isLoginCodeFormat("01234567")).toBe(true);
    expect(isLoginCodeFormat("012345")).toBe(true);
    expect(isLoginCodeFormat("0123456789")).toBe(true);
    expect(isLoginCodeFormat("12345")).toBe(false);
    expect(isLoginCodeFormat("01234567890")).toBe(false);
    expect(isLoginCodeFormat("0123a567")).toBe(false);
    expect(isLoginCodeFormat(" 01234567")).toBe(false);
  });

  it("入力欄は受け付ける桁まで入り、案内は8桁と書く", () => {
    expect(LOGIN_CODE_MAX_LENGTH).toBe(10);
    expect(LOGIN_TEXT.codeLabel).toBe("確認コード（8桁）");
    expect(LOGIN_TEXT.codeHelp).toBe("メールに記載の8桁のコードを入力してください。");
  });

  it("ローカルの Supabase（supabase/config.toml）のメールのコードの桁数と、案内の桁数が同じ", () => {
    const config = readFileSync(new URL("../../../supabase/config.toml", import.meta.url), "utf8");
    const email = config.split(/^\[auth\.email\]$/m)[1]?.split(/^\[/m)[0] ?? "";
    expect(email).toMatch(new RegExp(`^otp_length = ${LOGIN_CODE_DIGITS}$`, "m"));
  });

  it("確かめが続いて止められた（429）ときと、コードが違う・切れたときで文言を分ける", () => {
    expect(verifyCodeErrorText(429)).toBe(LOGIN_TEXT.verifyRateLimited);
    expect(verifyCodeErrorText(403)).toBe(LOGIN_TEXT.codeInvalid);
    expect(verifyCodeErrorText(undefined)).toBe(LOGIN_TEXT.codeInvalid);
  });
});

describe("ほかのサービスのアカウントでのログイン（設計判断 210・212・213・214・215）", () => {
  it("相手の画面でキャンセルした（access_denied・Apple の user_cancelled_authorize だけ）ときだけ、キャンセルと見なす", () => {
    expect(isOAuthCancel("access_denied", null)).toBe(true);
    expect(isOAuthCancel("access_denied", "")).toBe(true);
    // LINE の資料には大文字の書き方もある
    expect(isOAuthCancel("ACCESS_DENIED", null)).toBe(true);
    // Apple の画面でキャンセルを押したとき（設計判断 215）
    expect(isOAuthCancel("user_cancelled_authorize", null)).toBe(true);
    // 利用停止・登録の停止などは、Supabase が error_code を付ける（失敗として知らせる）
    expect(isOAuthCancel("access_denied", "user_banned")).toBe(false);
    expect(isOAuthCancel("access_denied", "signup_disabled")).toBe(false);
    expect(isOAuthCancel("user_cancelled_authorize", "user_banned")).toBe(false);
    expect(isOAuthCancel("server_error", null)).toBe(false);
    expect(isOAuthCancel("INVALID_SCOPE", null)).toBe(false);
    expect(isOAuthCancel("user_cancelled", null)).toBe(false);
    expect(isOAuthCancel("", null)).toBe(false);
    expect(isOAuthCancel(null, null)).toBe(false);
  });

  it("ボタンは LINE・Apple・Google・X・Facebook の順。LINE は Supabase のカスタムの連携（custom:line）、X は OAuth 2.0 の x、Facebook・Apple は facebook・apple（設計判断 213・214・215）", () => {
    expect(OAUTH_LOGIN_PROVIDERS).toEqual(["line", "apple", "google", "x", "facebook"]);
    expect(OAUTH_PROVIDER_ID).toEqual({
      line: "custom:line",
      apple: "apple",
      google: "google",
      x: "x",
      facebook: "facebook",
    });
    expect(OAUTH_LOGIN_TEXT.line).toBe(LINE_LOGIN_TEXT);
    expect(OAUTH_LOGIN_TEXT.apple).toBe(APPLE_LOGIN_TEXT);
    expect(OAUTH_LOGIN_TEXT.google).toBe(GOOGLE_LOGIN_TEXT);
    expect(OAUTH_LOGIN_TEXT.x).toBe(X_LOGIN_TEXT);
    expect(OAUTH_LOGIN_TEXT.facebook).toBe(FACEBOOK_LOGIN_TEXT);
    expect(LINE_LOGIN_TEXT.button).toBe("LINEでログイン");
    expect(APPLE_LOGIN_TEXT.button).toBe("Appleでサインイン");
    expect(X_LOGIN_TEXT.button).toBe("Xでログイン");
    expect(FACEBOOK_LOGIN_TEXT.button).toBe("Facebookでログイン");
  });

  it("戻りの URL の via は、決めたサービスの名前だけを受け付ける", () => {
    expect(isOAuthLoginProvider("line")).toBe(true);
    expect(isOAuthLoginProvider("apple")).toBe(true);
    expect(isOAuthLoginProvider("google")).toBe(true);
    expect(isOAuthLoginProvider("x")).toBe(true);
    expect(isOAuthLoginProvider("facebook")).toBe(true);
    expect(isOAuthLoginProvider("custom:line")).toBe(false);
    expect(isOAuthLoginProvider("twitter")).toBe(false);
    expect(isOAuthLoginProvider("LINE")).toBe(false);
    expect(isOAuthLoginProvider("Apple")).toBe(false);
    expect(isOAuthLoginProvider("X")).toBe(false);
    expect(isOAuthLoginProvider("Facebook")).toBe(false);
    expect(isOAuthLoginProvider("instagram")).toBe(false);
    expect(isOAuthLoginProvider("toString")).toBe(false);
    expect(isOAuthLoginProvider(null)).toBe(false);
  });

  it("Google はアカウントを毎回選んでもらい、LINE・Apple・X・Facebook には何も付けない", () => {
    expect(OAUTH_QUERY_PARAMS.google).toEqual({ prompt: "select_account" });
    expect(OAUTH_QUERY_PARAMS.line).toEqual({});
    expect(OAUTH_QUERY_PARAMS.apple).toEqual({});
    expect(OAUTH_QUERY_PARAMS.x).toEqual({});
    expect(OAUTH_QUERY_PARAMS.facebook).toEqual({});
  });
});
