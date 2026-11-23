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
});
