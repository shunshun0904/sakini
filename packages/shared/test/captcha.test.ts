import { describe, expect, it } from "vitest";
import {
  CAPTCHA_PAGE_PATH,
  TURNSTILE_ORIGIN,
  TURNSTILE_SCRIPT_URL,
  parseCaptchaMessage,
} from "../src/captcha";
import { APP_WEB_PAGES } from "../src/app-view";

describe("CAPTCHA（Turnstile。設計判断 109）", () => {
  it("Turnstile は Cloudflare の場所から、自分で描く形で読み込む", () => {
    expect(TURNSTILE_ORIGIN).toBe("https://challenges.cloudflare.com");
    expect(TURNSTILE_SCRIPT_URL).toBe(
      "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit",
    );
  });

  it("確認の画面は、アプリ用の表示で開く画面（規約など）とは別にする", () => {
    expect(CAPTCHA_PAGE_PATH).toBe("/captcha");
    expect(APP_WEB_PAGES as readonly string[]).not.toContain(CAPTCHA_PAGE_PATH);
  });

  it("トークン・期限切れ・失敗・使っていない、の知らせを読む", () => {
    expect(parseCaptchaMessage('{"type":"captcha-token","token":"abc"}')).toEqual({
      type: "captcha-token",
      token: "abc",
    });
    expect(parseCaptchaMessage('{"type":"captcha-expired"}')).toEqual({ type: "captcha-expired" });
    expect(parseCaptchaMessage('{"type":"captcha-error"}')).toEqual({ type: "captcha-error" });
    expect(parseCaptchaMessage('{"type":"captcha-disabled"}')).toEqual({
      type: "captcha-disabled",
    });
  });

  it("形が違うもの・空のトークン・JSON でないものは読まない", () => {
    expect(parseCaptchaMessage("not json")).toBeNull();
    expect(parseCaptchaMessage('{"type":"captcha-token","token":""}')).toBeNull();
    expect(parseCaptchaMessage('{"type":"captcha-token"}')).toBeNull();
    expect(parseCaptchaMessage('{"type":"other"}')).toBeNull();
    expect(parseCaptchaMessage("null")).toBeNull();
    expect(
      parseCaptchaMessage(`{"type":"captcha-token","token":"${"a".repeat(4097)}"}`),
    ).toBeNull();
  });
});
