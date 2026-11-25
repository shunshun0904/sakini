import type { ErrorEvent } from "@sentry/nextjs";
import { describe, expect, it } from "vitest";
import { scrubBreadcrumb, scrubEvent, stripQuery } from "./observability";

describe("Sentry に送る前に、個人情報になりうるものを消す", () => {
  it("URL の問い合わせ部分（署名付きURLのトークンなど）を消す", () => {
    expect(stripQuery("https://x.example/photo.jpg?token=secret")).toBe(
      "https://x.example/photo.jpg",
    );
    expect(stripQuery("/home")).toBe("/home");
  });

  it("利用者の情報、Cookie、本文、ヘッダー（端末の種類のほか）を消す", () => {
    const event = scrubEvent({
      type: undefined,
      user: { id: "u1", email: "a@example.com" },
      request: {
        url: "https://sakini.example/api/x?code=1",
        cookies: { "sb-access-token": "t" },
        data: { self_intro: "本文" },
        query_string: "code=1",
        headers: { authorization: "Bearer t", "user-agent": "Mobile" },
      },
      breadcrumbs: [{ category: "fetch", data: { url: "https://s.example/a.jpg?token=t" } }],
    } as ErrorEvent);
    expect(event.user).toBeUndefined();
    expect(event.request).toEqual({
      url: "https://sakini.example/api/x",
      headers: { "user-agent": "Mobile" },
    });
    expect(event.breadcrumbs?.[0]?.data?.url).toBe("https://s.example/a.jpg");
  });

  it("画面の移動のパンくずからも問い合わせ部分を消す", () => {
    expect(
      scrubBreadcrumb({ category: "navigation", data: { from: "/a?x=1", to: "/b?y=2" } }).data,
    ).toEqual({ from: "/a", to: "/b" });
  });

  it("例外の文・追加の情報・console のパンくずに載ったメールアドレスや DB の行の中身を伏せる", () => {
    const event = scrubEvent({
      type: undefined,
      message: "mail to a@example.com failed",
      exception: { values: [{ type: "Error", value: "Failing row contains (u1, 本文)" }] },
      extra: { details: "Key (email)=(b@example.com) already exists." },
      breadcrumbs: [
        {
          category: "console",
          message: "[mail] failed to send c@example.com",
          data: { arguments: [{ to: "c@example.com" }] },
        },
      ],
    } as ErrorEvent);
    const text = JSON.stringify(event);
    expect(text).not.toContain("@example.com");
    expect(event.exception?.values?.[0]?.value).toBe("Failing row contains (省略)");
    expect(event.breadcrumbs?.[0]?.data).toBeUndefined();
  });
});
