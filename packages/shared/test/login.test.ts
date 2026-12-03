import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  LOGIN_CODE_DIGITS,
  LOGIN_CODE_MAX_LENGTH,
  LOGIN_TEXT,
  isLoginCodeFormat,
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
