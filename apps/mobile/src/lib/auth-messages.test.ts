import {
  CAPTCHA_ERROR_MESSAGE,
  isValidCode,
  normalizeCode,
  passwordLoginErrorMessage,
  sendCodeErrorMessage,
} from "./auth-messages";

describe("確認コード", () => {
  it("空白を除き、全角の数字を半角にする", () => {
    expect(normalizeCode(" １２３ ４５６ ")).toBe("123456");
    expect(normalizeCode("012345")).toBe("012345");
  });

  it("6桁の数字だけを受け付ける", () => {
    expect(isValidCode("012345")).toBe(true);
    expect(isValidCode("12345")).toBe(false);
    expect(isValidCode("1234567")).toBe(false);
    expect(isValidCode("12a456")).toBe(false);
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
