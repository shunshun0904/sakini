import { describe, expect, it } from "vitest";
import {
  HOW_IT_WORKS_IMAGE_SIZE,
  HOW_IT_WORKS_STEPS,
  HOW_IT_WORKS_STEP_IDS,
  MINIMUM_AGE,
  ONBOARDING_STEPS,
  questionnaireSize,
} from "../src";

describe("マッチングまでの流れ（設計判断 221）", () => {
  it("5段が、登録の順（質問票 → あなたのAI → 年齢確認）のあとに AIマッチング・本マッチングの順で並ぶ", () => {
    expect(HOW_IT_WORKS_STEPS.map((step) => step.id)).toEqual([...HOW_IT_WORKS_STEP_IDS]);
    // 登録の3段は、登録の手続きの並び（ONBOARDING_STEPS）と同じ順
    const onboarding = ONBOARDING_STEPS.map((step) => step.key);
    expect(onboarding.indexOf("profile")).toBeLessThan(onboarding.indexOf("agent"));
    expect(onboarding.indexOf("agent")).toBeLessThan(onboarding.indexOf("age"));
  });

  it("段の名前は STEP 1〜5 と、登録・AIマッチング・本マッチングのどこか", () => {
    expect(HOW_IT_WORKS_STEPS.map((step) => step.label)).toEqual([
      "STEP 1　登録",
      "STEP 2　登録",
      "STEP 3　登録",
      "STEP 4　AIマッチング",
      "STEP 5　本マッチング",
    ]);
  });

  it("質問の数と利用できる年齢は、定義の値から書く（変えたら文言も変わる）", () => {
    const byId = Object.fromEntries(HOW_IT_WORKS_STEPS.map((step) => [step.id, step]));
    expect(byId.questions?.body).toContain(`${questionnaireSize().questions}問`);
    expect(byId["age-check"]?.body).toContain(`${MINIMUM_AGE}歳未満の方はご利用いただけません`);
    // いいねは2晩目の6時から（proposals.likes_from）
    expect(byId.match?.body).toContain("2日目の朝から");
  });

  it("どの段にも、見出し・説明・絵の代替テキストがあり、代替テキストは見出しの繰り返しではない", () => {
    for (const step of HOW_IT_WORKS_STEPS) {
      expect(step.title.length).toBeGreaterThan(0);
      expect(step.body.length).toBeGreaterThan(0);
      expect(step.alt.length).toBeGreaterThan(10);
      expect(step.alt).not.toContain(step.title);
    }
  });

  it("絵は横長で、ほぼ 4:3（Web とアプリの絵の枠の比率）", () => {
    const ratio = HOW_IT_WORKS_IMAGE_SIZE.width / HOW_IT_WORKS_IMAGE_SIZE.height;
    expect(ratio).toBeGreaterThan(1.3);
    expect(ratio).toBeLessThan(1.36);
  });
});
