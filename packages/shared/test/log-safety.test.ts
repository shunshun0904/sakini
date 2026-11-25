import { describe, expect, it } from "vitest";
import { redactDeep, redactError, redactText } from "../src/log-safety";

describe("ログと Sentry に個人情報を残さない（設計判断 84）", () => {
  it("メールアドレスと、DB のエラーに載る行の中身を伏せる", () => {
    expect(redactText("failed to send to hanako@example.com")).toBe(
      "failed to send to [メールアドレス]",
    );
    expect(
      redactText('violates check constraint "x"\nFailing row contains (u1, 自己紹介の本文)'),
    ).toBe('violates check constraint "x"\nFailing row contains (省略)');
    expect(redactText("Key (email)=(taro@example.com) already exists.")).toBe(
      "Key (省略) already exists.",
    );
    expect(redactText("session 123 failed")).toBe("session 123 failed");
  });

  it("Supabase のエラーは details を落とし、コードと文だけを残す", () => {
    expect(
      redactError({
        code: "23514",
        message: 'new row violates check constraint "messages_body_check"',
        details: "Failing row contains (m1, u1, 本文)",
        hint: null,
      }),
    ).toEqual({
      code: "23514",
      message: 'new row violates check constraint "messages_body_check"',
    });
  });

  it("例外は名前・文・スタックを伏せてから残す", () => {
    const error = new Error("could not reach a@example.com");
    const redacted = redactError(error) as { name: string; message: string; stack?: string };
    expect(redacted.name).toBe("Error");
    expect(redacted.message).toBe("could not reach [メールアドレス]");
    expect(redacted.stack).not.toContain("a@example.com");
  });

  it("入れ子の中も伏せる", () => {
    expect(redactDeep({ a: ["b@example.com", { c: "Key (x)=(y)" }], n: 1 })).toEqual({
      a: ["[メールアドレス]", { c: "Key (省略)" }],
      n: 1,
    });
  });
});
