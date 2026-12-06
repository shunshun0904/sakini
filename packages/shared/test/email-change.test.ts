import { describe, expect, it } from "vitest";
import {
  emailChangeErrorText,
  emailChangeRequestSchema,
  emailRegistrationErrorText,
} from "../src/email-change";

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

describe("emailRegistrationErrorText（設計判断 211）", () => {
  it("断られたときは、使われているかを伝えずに、そのメールアドレスでのログインを案内する", () => {
    const taken = emailRegistrationErrorText({ code: "email_exists" });
    expect(taken).toBe(emailRegistrationErrorText({ code: "email_address_invalid" }));
    expect(taken).toBe(emailRegistrationErrorText({ code: "validation_failed" }));
    expect(taken).toContain("そのメールアドレスでログイン");
    expect(taken).not.toContain("使われて");
  });

  it("送りすぎのときと、そのほかのときは、変更と同じ文言", () => {
    expect(emailRegistrationErrorText({ status: 429 })).toBe(emailChangeErrorText({ status: 429 }));
    expect(emailRegistrationErrorText({ code: "over_email_send_rate_limit" })).toContain(
      "回数が多すぎます",
    );
    expect(emailRegistrationErrorText({})).toBe(emailChangeErrorText({}));
  });
});
