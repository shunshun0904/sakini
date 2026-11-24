import nodemailer from "nodemailer";
import { describe, expect, it } from "vitest";

/**
 * Amazon SES の SMTP への送信（テストの抜け：Notion #66）。
 * 本番の MAIL_SMTP_URL は、手順書（docs/deployment.md の「メール（Amazon SES）」）のとおり
 * smtps://<ユーザー名>:<URL 用に符号化したパスワード>@email-smtp.ap-northeast-1.amazonaws.com:465 の形。
 * SES のパスワードには / や + や = が入ることがあるため、元の文字に戻して認証に使うことを確かめる。
 */
function smtpOptions(url: string) {
  const transport = nodemailer.createTransport(url) as unknown as {
    transporter: {
      options: {
        host?: string;
        port?: number;
        secure?: boolean;
        auth?: { user?: string; pass?: string } | null;
      };
    };
  };
  return transport.transporter.options;
}

describe("メールの送り先（SMTP）", () => {
  it("SES：暗号化した接続（465）で、符号化したパスワードを元に戻して認証する", () => {
    const options = smtpOptions(
      "smtps://AKIAEXAMPLE:p%2Fw%2Bd%3D@email-smtp.ap-northeast-1.amazonaws.com:465",
    );
    expect(options.host).toBe("email-smtp.ap-northeast-1.amazonaws.com");
    expect(options.port).toBe(465);
    expect(options.secure).toBe(true);
    expect(options.auth).toEqual({ user: "AKIAEXAMPLE", pass: "p/w+d=" });
  });

  it("ローカル（Mailpit）：暗号化も認証もしない", () => {
    const options = smtpOptions("smtp://127.0.0.1:54325");
    expect(options.host).toBe("127.0.0.1");
    expect(options.port).toBe(54325);
    expect(options.secure).toBe(false);
    expect(options.auth ?? null).toBeNull();
  });
});
