import { describe, expect, it } from "vitest";
import { redirectToPath } from "./redirect-response";

describe("redirectToPath", () => {
  it("Location は相対のパスのまま返す（ブラウザが今開いている URL を基に解く。設計判断 159）", () => {
    const response = redirectToPath("/onboarding?step=1");
    expect(response.status).toBe(307);
    expect(response.headers.get("location")).toBe("/onboarding?step=1");
    expect(redirectToPath("/", 303).status).toBe(303);
  });

  it("サイトの外へは移さない", () => {
    expect(() => redirectToPath("https://evil.example")).toThrow();
    expect(() => redirectToPath("//evil.example")).toThrow();
    expect(() => redirectToPath("/\\evil.example")).toThrow();
  });
});
