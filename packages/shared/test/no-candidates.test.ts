import { describe, expect, it } from "vitest";
import { NO_CANDIDATES_TEXT, findQuestion, widenActions } from "../src";

const row = (question_id: string, answer: unknown) => ({ question_id, answer });

describe("widenActions（条件を広げる案内。設計判断 245）", () => {
  it("お相手を絞っている条件だけを、直す設問への案内にする", () => {
    const actions = widenActions([
      row("partner_age_range", { min: 28, max: 35 }),
      row("partner_smoking", "non_smoker_only"),
      row("children_dealbreaker", true),
    ]);
    expect(actions.map((a) => a.step)).toEqual([
      "partner_age_range",
      "partner_smoking",
      "children_dealbreaker",
    ]);
    // 行き先は、質問票にある設問
    for (const action of actions) expect(findQuestion(action.step)).toBeTruthy();
  });

  it("もう広い条件・読めない答えは案内しない", () => {
    expect(
      widenActions([
        row("partner_age_range", { min: 20, max: 60 }),
        row("partner_smoking", "prefer_non_smoker"),
        row("children_dealbreaker", false),
      ]),
    ).toEqual([]);
    expect(widenActions([row("partner_age_range", null)])).toEqual([]);
    expect(widenActions([])).toEqual([]);
  });

  it("話したことがあるかどうかで、理由の見出しを変える", () => {
    expect(NO_CANDIDATES_TEXT.title(3)).toContain("ひととおりお話ししました");
    expect(NO_CANDIDATES_TEXT.title(0)).toContain("まだいません");
    expect(NO_CANDIDATES_TEXT.title(null)).toContain("まだいません");
  });
});
