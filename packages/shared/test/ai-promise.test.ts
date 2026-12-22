import { describe, expect, it } from "vitest";
import { AI_PROMISE_SECTIONS, AI_PROMISE_SECTION_IDS, AUTO_MATCHING_TEXT } from "../src";

describe("あなたのAIの約束（設計判断 250）", () => {
  it("話すこと・話さないこと・決めること・止められることを、この順に出す", () => {
    expect(AI_PROMISE_SECTIONS.map((s) => s.id)).toEqual([...AI_PROMISE_SECTION_IDS]);
    for (const section of AI_PROMISE_SECTIONS) {
      expect(section.items.length).toBeGreaterThan(0);
      expect(section.items.length).toBeLessThanOrEqual(4);
    }
  });

  it("止め方は、設定の画面と同じ名前で書く", () => {
    const stop = AI_PROMISE_SECTIONS.find((s) => s.id === "stop")!.items.join("");
    expect(stop).toContain(AUTO_MATCHING_TEXT.settingLabel);
    expect(stop).toContain("お相手探しをお休みする");
  });

  it("絶対に起きないとは書かない（AI は間違えることがある）", () => {
    expect(JSON.stringify(AI_PROMISE_SECTIONS)).not.toMatch(/絶対|必ず|100%/);
  });
});
