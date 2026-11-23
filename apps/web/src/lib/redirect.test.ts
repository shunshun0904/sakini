import { describe, expect, it } from "vitest";
import { safeNextPath } from "./redirect";

describe("safeNextPath", () => {
  it("サイト内のパスはそのまま使う", () => {
    expect(safeNextPath("/home")).toBe("/home");
    expect(safeNextPath("/onboarding/age?x=1")).toBe("/onboarding/age?x=1");
  });

  it("外部への遷移は既定のパスに置き換える", () => {
    expect(safeNextPath("https://evil.example")).toBe("/onboarding");
    expect(safeNextPath("//evil.example")).toBe("/onboarding");
    expect(safeNextPath("/\\evil.example")).toBe("/onboarding");
    expect(safeNextPath(null)).toBe("/onboarding");
  });
});
