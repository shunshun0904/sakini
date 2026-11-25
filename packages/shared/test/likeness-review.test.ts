import { describe, expect, it } from "vitest";
import {
  LIKENESS_REVIEW,
  QUESTIONNAIRE_REVIEW_TEXT,
  shouldSuggestQuestionnaireReview,
} from "../src/likeness-review";
import { findQuestion } from "../src/questionnaire/definition";

describe("shouldSuggestQuestionnaireReview", () => {
  it("今のあなたのAIへの評価がまだなければ勧めない", () => {
    expect(shouldSuggestQuestionnaireReview([])).toBe(false);
  });

  it("1件でも「あまり自分らしくない」以下なら勧める", () => {
    expect(shouldSuggestQuestionnaireReview([1])).toBe(true);
    expect(shouldSuggestQuestionnaireReview([2])).toBe(true);
    expect(shouldSuggestQuestionnaireReview([3])).toBe(false);
  });

  it("新しいものから3件の平均が 2.5 以下なら勧める", () => {
    expect(shouldSuggestQuestionnaireReview([2, 3])).toBe(true); // 2.5
    expect(shouldSuggestQuestionnaireReview([2, 3, 3])).toBe(false); // 2.67
    expect(shouldSuggestQuestionnaireReview([2, 2, 3])).toBe(true); // 2.33
  });

  it("4件目より古い評価は見ない（直近で良くなっていれば勧めない）", () => {
    expect(shouldSuggestQuestionnaireReview([4, 4, 3, 1, 1])).toBe(false);
    expect(shouldSuggestQuestionnaireReview([1, 1, 2, 5, 5])).toBe(true);
    expect(LIKENESS_REVIEW.recent).toBe(3);
  });

  it("たまたま1回低くても、ほかが高ければ勧めない", () => {
    expect(shouldSuggestQuestionnaireReview([1, 5, 4])).toBe(false);
  });
});

describe("QUESTIONNAIRE_REVIEW_TEXT", () => {
  it("開く設問は、質問票にある", () => {
    for (const action of QUESTIONNAIRE_REVIEW_TEXT.actions) {
      expect(findQuestion(action.step), action.step).toBeDefined();
    }
  });
});
