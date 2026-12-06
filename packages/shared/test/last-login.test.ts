import { describe, expect, it } from "vitest";
import {
  LAST_LOGIN_COOKIE,
  LAST_LOGIN_MAX_AGE_SECONDS,
  LAST_LOGIN_TEXT,
  LOGIN_METHODS,
  isLoginMethod,
  isLoginMethodEnabled,
  lastLoginToShow,
  parseLastLogin,
  previousLoginToWarn,
  recordLogin,
  serializeLastLogin,
  settleLastLogin,
  switchBackLastLogin,
} from "../src/last-login";
import { OAUTH_LOGIN_PROVIDERS } from "../src/login";

describe("前回のログインの方法（設計判断 216）", () => {
  it("方法はメールと、ほかのサービスのアカウントでのログイン（電話番号は作るときに足す）", () => {
    expect(LOGIN_METHODS).toEqual(["email", ...OAUTH_LOGIN_PROVIDERS]);
    expect(isLoginMethod("email")).toBe(true);
    expect(isLoginMethod("line")).toBe(true);
    expect(isLoginMethod("phone")).toBe(false);
    expect(isLoginMethod("")).toBe(false);
    expect(isLoginMethod(undefined)).toBe(false);
  });

  it("Cookie は1年覚え、名前はほかの Cookie と同じ sakini_ で始める", () => {
    expect(LAST_LOGIN_COOKIE).toBe("sakini_last_login");
    expect(LAST_LOGIN_MAX_AGE_SECONDS).toBe(31_536_000);
  });

  it("しまった値を読み、形が違えば何も出さない", () => {
    expect(parseLastLogin("line")).toEqual({ last: "line", previous: null });
    expect(parseLastLogin("google.line")).toEqual({ last: "google", previous: "line" });
    expect(parseLastLogin("email.apple")).toEqual({ last: "email", previous: "apple" });
    // 前の方法だけ形が違う・同じ方法がくり返されたときは、前の方法を捨てる
    expect(parseLastLogin("google.unknown")).toEqual({ last: "google", previous: null });
    expect(parseLastLogin("google.google")).toEqual({ last: "google", previous: null });
    expect(parseLastLogin("google.")).toEqual({ last: "google", previous: null });
    expect(parseLastLogin("unknown")).toBeNull();
    expect(parseLastLogin("unknown.line")).toBeNull();
    expect(parseLastLogin("google.line.x")).toBeNull();
    expect(parseLastLogin("")).toBeNull();
    expect(parseLastLogin(null)).toBeNull();
    expect(parseLastLogin(undefined)).toBeNull();
  });

  it("しまう形は読める形と同じ", () => {
    for (const state of [
      { last: "line", previous: null },
      { last: "google", previous: "line" },
    ] as const) {
      expect(parseLastLogin(serializeLastLogin(state))).toEqual(state);
    }
    expect(serializeLastLogin({ last: "x", previous: null })).toBe("x");
    expect(serializeLastLogin({ last: "x", previous: "email" })).toBe("x.email");
  });

  it("ログインのたびに覚え直す（違う方法なら、前の方法を残す。同じ方法なら、残した前の方法もそのまま）", () => {
    expect(recordLogin(null, "line")).toEqual({ last: "line", previous: null });
    expect(recordLogin({ last: "line", previous: null }, "line")).toEqual({
      last: "line",
      previous: null,
    });
    expect(recordLogin({ last: "line", previous: null }, "google")).toEqual({
      last: "google",
      previous: "line",
    });
    // 登録の途中で同じ方法で入り直しても、注意を出し続ける
    expect(recordLogin({ last: "google", previous: "line" }, "google")).toEqual({
      last: "google",
      previous: "line",
    });
    expect(recordLogin({ last: "google", previous: "line" }, "email")).toEqual({
      last: "email",
      previous: "google",
    });
  });

  it("同意が済んだら前の方法を忘れ、注意から戻るときは前の方法を前回に戻す", () => {
    expect(settleLastLogin({ last: "google", previous: "line" })).toEqual({
      last: "google",
      previous: null,
    });
    expect(settleLastLogin({ last: "google", previous: null })).toEqual({
      last: "google",
      previous: null,
    });
    expect(settleLastLogin(null)).toBeNull();
    expect(switchBackLastLogin({ last: "google", previous: "line" })).toEqual({
      last: "line",
      previous: null,
    });
    // 前の方法がなければ変えない
    expect(switchBackLastLogin({ last: "google", previous: null })).toEqual({
      last: "google",
      previous: null,
    });
    expect(switchBackLastLogin(null)).toBeNull();
  });

  it("いま使えない方法（設定で止めたサービス）は出さない。メールはいつも使える", () => {
    expect(isLoginMethodEnabled("email", [])).toBe(true);
    expect(isLoginMethodEnabled("line", ["line"])).toBe(true);
    expect(isLoginMethodEnabled("line", ["google"])).toBe(false);

    expect(lastLoginToShow({ last: "line", previous: null }, ["line", "google"])).toBe("line");
    expect(lastLoginToShow({ last: "line", previous: null }, ["google"])).toBeNull();
    expect(lastLoginToShow({ last: "email", previous: null }, [])).toBe("email");
    expect(lastLoginToShow(null, ["line"])).toBeNull();

    expect(previousLoginToWarn({ last: "google", previous: "line" }, ["line", "google"])).toBe(
      "line",
    );
    // 前の方法でログインし直せないときは、注意を出さない
    expect(previousLoginToWarn({ last: "google", previous: "line" }, ["google"])).toBeNull();
    expect(previousLoginToWarn({ last: "line", previous: "email" }, ["line"])).toBe("email");
    expect(previousLoginToWarn({ last: "google", previous: null }, ["google"])).toBeNull();
    expect(previousLoginToWarn(null, ["google"])).toBeNull();
  });

  it("文言（Apple はボタンに合わせて「サインイン」）", () => {
    expect(LAST_LOGIN_TEXT.badge).toBe("前回のログイン");
    expect(LAST_LOGIN_TEXT.notice("line")).toBe("前回はLINEでログインしました。");
    expect(LAST_LOGIN_TEXT.notice("email")).toBe("前回はメールアドレスでログインしました。");
    expect(LAST_LOGIN_TEXT.notice("apple")).toBe("前回はAppleでサインインしました。");
    expect(LAST_LOGIN_TEXT.otherAccount("line")).toBe(
      "前回はLINEでログインしていました。前のアカウントを使うときは、ログアウトしてLINEでログインし直してください。",
    );
    expect(LAST_LOGIN_TEXT.otherAccount("apple")).toBe(
      "前回はAppleでサインインしていました。前のアカウントを使うときは、ログアウトしてAppleでサインインし直してください。",
    );
    expect(LAST_LOGIN_TEXT.switchBack("google")).toBe("ログアウトしてGoogleでログインし直す");
    for (const method of LOGIN_METHODS) {
      expect(LAST_LOGIN_TEXT.notice(method)).toMatch(/^前回は.+で(ログイン|サインイン)しました。$/);
    }
  });
});
