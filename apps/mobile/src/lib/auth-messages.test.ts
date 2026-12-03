import { isLoginCodeFormat } from "@sakini/shared";
import {
  CAPTCHA_ERROR_MESSAGE,
  normalizeCode,
  passwordLoginErrorMessage,
  sendCodeErrorMessage,
} from "./auth-messages";

describe("確認コード", () => {
  it("空白を除き、全角の数字を半角にする", () => {
    expect(normalizeCode(" １２３ ４５６ ")).toBe("123456");
    expect(normalizeCode("012345")).toBe("012345");
  });

  it("全角や空白の混じった8桁のコードも、整えると受け付ける（設計判断 183）", () => {
    expect(isLoginCodeFormat(normalizeCode(" １２３４ ５６７８ "))).toBe(true);
    // 移る間は6〜10桁を受け付ける。それより短い・長いものは受け付けない
    expect(isLoginCodeFormat(normalizeCode("12 345"))).toBe(false);
    expect(isLoginCodeFormat(normalizeCode("1234 5678 901"))).toBe(false);
    expect(isLoginCodeFormat(normalizeCode("1234567a"))).toBe(false);
  });
});

describe("メールを送れなかったときの文言", () => {
  it("送りすぎ（429）とそれ以外を分ける", () => {
    expect(sendCodeErrorMessage(429)).toContain("少し時間をおいて");
    expect(sendCodeErrorMessage(400)).toContain("メールアドレスを確認");
    expect(sendCodeErrorMessage(undefined)).toContain("メールアドレスを確認");
  });
});

describe("ロボットによる操作でないことを確かめられなかったとき（CAPTCHA。設計判断 109）", () => {
  it("Supabase の captcha_failed は、送りすぎより先に確認の失敗として伝える", () => {
    expect(sendCodeErrorMessage(400, "captcha_failed")).toBe(CAPTCHA_ERROR_MESSAGE);
    expect(passwordLoginErrorMessage(400, "captcha_failed")).toBe(CAPTCHA_ERROR_MESSAGE);
    expect(sendCodeErrorMessage(429, "over_email_send_rate_limit")).toContain("少し時間をおいて");
  });
});

describe("審査用のログイン（パスワード）に失敗したときの文言", () => {
  it("続けて失敗した（429）ときと、それ以外（違うパスワードなど）を分ける", () => {
    expect(passwordLoginErrorMessage(429)).toBe(
      "続けて失敗したため、少し時間をおいてからお試しください。",
    );
    expect(passwordLoginErrorMessage(400)).toBe("メールアドレスかパスワードが正しくありません。");
    expect(passwordLoginErrorMessage(undefined)).toBe(
      "メールアドレスかパスワードが正しくありません。",
    );
  });
});
