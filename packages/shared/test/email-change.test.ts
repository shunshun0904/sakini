import { describe, expect, it } from "vitest";
import { emailChangeErrorText, emailChangeRequestSchema } from "../src/email-change";

describe("emailChangeRequestSchema", () => {
  it("前後の空白を取り、小文字にそろえる", () => {
    expect(emailChangeRequestSchema.parse({ email: "  Hanako@Example.COM " })).toEqual({
      email: "hanako@example.com",
    });
  });

  it("形式が正しくなければ通さない", () => {
    const result = emailChangeRequestSchema.safeParse({ email: "hanako@" });
    expect(result.success).toBe(false);
    expect(result.error?.issues[0]?.message).toBe("メールアドレスの形式が正しくありません");
  });
});

describe("emailChangeErrorText", () => {
  it("ほかの人が使っているアドレスでも、そうとは伝えない", () => {
    const taken = emailChangeErrorText({ code: "email_exists" });
    expect(taken).toBe(emailChangeErrorText({ code: "email_address_invalid" }));
    expect(taken).not.toContain("使われて");
  });

  it("送りすぎのときと、そのほかのとき", () => {
    expect(emailChangeErrorText({ code: "over_email_send_rate_limit" })).toContain(
      "回数が多すぎます",
    );
    expect(emailChangeErrorText({ status: 429 })).toContain("回数が多すぎます");
    expect(emailChangeErrorText({})).toContain("通信状態");
  });
});
