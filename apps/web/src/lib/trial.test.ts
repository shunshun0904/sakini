import { describe, expect, it } from "vitest";
import { TRIAL_QUESTIONS, trialResult, trialSeed, type TrialAnswers } from "./trial";

const base: TrialAnswers = {
  tone: "polite",
  message_length: "medium",
  emoji: "none",
  humor: "low",
  interests: "travel",
  weekend_style: "outdoor",
  life_priorities: "family",
};
const mine = (answers: TrialAnswers) =>
  (trialResult(answers)?.messages ?? []).filter((m) => m.speaker === "a").map((m) => m.content);

describe("登録の前に試せる見本（設計判断 248）", () => {
  it("6〜8問で、選択肢には表示名がある", () => {
    expect(TRIAL_QUESTIONS.length).toBeGreaterThanOrEqual(6);
    expect(TRIAL_QUESTIONS.length).toBeLessThanOrEqual(8);
    for (const q of TRIAL_QUESTIONS) {
      expect(q.options.length).toBeGreaterThan(1);
      for (const o of q.options) expect(o.label).not.toBe("");
    }
  });

  it("どの答えの組み合わせでも、文が欠けずに会話ができる", () => {
    for (const q of TRIAL_QUESTIONS) {
      for (const o of q.options) {
        for (const tone of ["polite", "casual", "adaptive"]) {
          const answers = { ...base, tone, humor: "high", message_length: "long", [q.id]: o.value };
          const result = trialResult(answers);
          expect(result?.messages).toHaveLength(6);
          expect(JSON.stringify(result)).not.toMatch(/undefined|null/);
          expect(result?.styleLabels).toHaveLength(4);
        }
      }
    }
  });

  it("答えが足りない・知らない値なら作らない", () => {
    expect(trialResult({})).toBeNull();
    expect(trialResult({ ...base, tone: "constructor" })).toBeNull();
  });

  it("話し方の答えが、口調・長さ・絵文字・冗談に表れる", () => {
    const polite = mine(base);
    expect(polite.join("")).toContain("です。");
    expect(mine({ ...base, tone: "casual" }).join("")).not.toContain("です");
    // 相手に合わせる：お相手がていねいに話すので、ていねいに話す
    expect(mine({ ...base, tone: "adaptive" })).toEqual(polite);
    const length = (value: string) => mine({ ...base, message_length: value }).join("").length;
    expect(length("short")).toBeLessThan(length("medium"));
    expect(length("medium")).toBeLessThan(length("long"));
    const emojis = (value: string) =>
      mine({ ...base, emoji: value }).filter((t) => /\p{Extended_Pictographic}/u.test(t)).length;
    expect([emojis("none"), emojis("sometimes"), emojis("often")]).toEqual([0, 1, 3]);
    expect(mine({ ...base, humor: "high" })[1]).toContain("おみやげ");
  });

  it("アバターの種は、答えが同じなら同じ", () => {
    expect(trialSeed(base)).toBe(trialSeed({ ...base }));
    expect(trialSeed(base)).not.toBe(trialSeed({ ...base, humor: "high" }));
  });
});
