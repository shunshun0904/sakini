import { isValidCode, normalizeCode, sendCodeErrorMessage } from "./auth-messages";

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
