import { MINIMUM_AGE } from "@sakini/shared";
import { describe, expect, it } from "vitest";
import { topFaq } from "./top-faq";

describe("トップのよくある質問（設計判断 247）", () => {
  it("質問は重ならず、どれも答えがある", () => {
    const items = topFaq("prelaunch");
    expect(new Set(items.map((item) => item.q)).size).toBe(items.length);
    for (const item of items) {
      expect(item.q.endsWith("？")).toBe(true);
      expect(item.a.length).toBeGreaterThan(20);
    }
    expect(items.some((item) => item.a.includes(`${MINIMUM_AGE}歳未満`))).toBe(true);
  });

  it("正式公開の後は、料金の答えに、男性・その他の方のメッセージが有料会員であることを書く", () => {
    const answer = (phase: "beta" | "live") =>
      topFaq(phase).find((item) => item.q === "お金はかかりますか？")?.a;
    expect(answer("beta")).not.toContain("有料会員");
    expect(answer("live")).toContain("有料会員");
  });
});
