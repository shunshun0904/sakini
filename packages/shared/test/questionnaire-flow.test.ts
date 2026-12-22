import { describe, expect, it } from "vitest";
import {
  ALL_QUESTIONS,
  BACKDROPS,
  BACKDROP_BUBBLES,
  BACKDROP_BUBBLE_SPOTS,
  BACKDROP_EVERY,
  MATCHING_COUNT_MIN,
  QUESTIONNAIRE,
  QUESTION_FLOW,
  advancesOnSelect,
  aiReaction,
  aiUnderstanding,
  backdropNames,
  birthDateRangeForAges,
  findQuestion,
  flowIndexOf,
  flowProgress,
  flowRemainingText,
  matchingCountFilter,
  matchingCountText,
  questionnaireThanks,
  resumeFlowIndex,
  selfIntroDraft,
  stepCheer,
  type Answers,
  type Question,
} from "../src";

/** すべての設問に、定義から作った正しい回答を入れる（必須だけなら requiredOnly） */
function filledAnswers(requiredOnly = true): Answers {
  const answers: Answers = {};
  for (const question of ALL_QUESTIONS) {
    if (requiredOnly && !question.required) continue;
    switch (question.type) {
      case "single":
        answers[question.id] = question.options[0]?.value ?? "";
        break;
      case "multi":
        answers[question.id] = [question.options[0]?.value ?? ""];
        break;
      case "text":
        answers[question.id] = "あ".repeat(Math.max(question.minLength ?? 1, 1));
        break;
      case "range":
        answers[question.id] = { min: question.min, max: question.max };
        break;
      case "boolean":
        answers[question.id] = false;
        break;
      case "prefectures":
        answers[question.id] = ["13"];
        break;
    }
  }
  return answers;
}

const q = (id: string): Question => {
  const found = findQuestion(id);
  if (!found) throw new Error(id);
  return found;
};

describe("1問ずつ進める質問票（設計判断 136）", () => {
  it("全部の設問を、段の順・段の中の順に1列に並べる", () => {
    expect(QUESTION_FLOW).toHaveLength(ALL_QUESTIONS.length);
    expect(QUESTION_FLOW[0]).toMatchObject({ stepIndex: 0, questionIndex: 0, number: 1 });
    expect(QUESTION_FLOW[0]?.question.id).toBe("display_name");
    expect(flowIndexOf(1, 0)).toBe(
      QUESTION_FLOW.findIndex((f) => f.question.id === "partner_age_range"),
    );
    expect(flowProgress(0)).toEqual({
      number: 1,
      total: ALL_QUESTIONS.length,
      left: ALL_QUESTIONS.length - 1,
    });
  });

  it("続きは、まだ答えていない最初の必須の設問から。全部答えていれば最後の設問", () => {
    expect(resumeFlowIndex({})).toBe(0);
    expect(
      QUESTION_FLOW[resumeFlowIndex({ display_name: "ひより", gender: "female" })]?.question.id,
    ).toBe("seeking_gender");
    expect(resumeFlowIndex(filledAnswers())).toBe(QUESTION_FLOW.length - 1);
  });

  it("1つ選ぶ設問と、はい・いいえは、選んだら次へ進む", () => {
    expect(advancesOnSelect(q("gender"))).toBe(true);
    expect(advancesOnSelect(q("children_dealbreaker"))).toBe(true);
    expect(advancesOnSelect(q("interests"))).toBe(false);
    expect(advancesOnSelect(q("self_intro"))).toBe(false);
  });

  it("理解度は答えるほど上がり、全部答えて自己紹介が100文字以上なら100", () => {
    expect(aiUnderstanding({})).toBe(0);
    const some = aiUnderstanding({ display_name: "ひより", gender: "female" });
    expect(some).toBeGreaterThan(0);
    const all = filledAnswers(false);
    const shortIntro = aiUnderstanding({ ...all, self_intro: "あ".repeat(30) });
    const longIntro = aiUnderstanding({ ...all, self_intro: "あ".repeat(100) });
    expect(longIntro).toBe(100);
    expect(shortIntro).toBeLessThan(longIntro);
  });

  it("あなたのAIのひとことは、仕組みのとおりのことだけを言う", () => {
    expect(aiReaction(q("display_name"), "ひより")).toBe(
      "ひよりさん、よろしくお願いします。あなたの代わりに話すAIです。",
    );
    expect(aiReaction(q("occupation"), "employee")).toBe("「会社員」ですね。覚えておきます。");
    expect(aiReaction(q("smoking"), "never")).toBe(
      "「吸わない」ですね。お相手を探すときに使います。",
    );
    expect(aiReaction(q("tone"), "polite")).toMatch(/で話すようにします。$/);
    expect(aiReaction(q("interests"), ["travel", "gourmet", "art"])).toBe(
      "旅行、グルメ・カフェなど3つですね。話のきっかけにします。",
    );
    expect(aiReaction(q("partner_age_range"), { min: 28, max: 40 })).toBe(
      "28〜40歳の方を探します。",
    );
    expect(aiReaction(q("partner_prefectures"), ["13", "14"])).toBe(
      "2つの都道府県の人を優先して紹介します。",
    );
    expect(aiReaction(q("occupation"), "")).toBeNull();
    expect(aiReaction(q("occupation"), "unknown")).toBeNull();
  });

  it("答え方（厳密さとノリの段階）は任意の1つ選ぶ設問で、選べば話し方のひとこと、選ばなければ飛ばせる（設計判断 226）", () => {
    const strictness = q("strictness");
    expect(strictness).toMatchObject({ type: "single", required: false });
    if (strictness.type !== "single") throw new Error("strictness");
    expect(strictness.options.map((o) => [o.value, o.label])).toEqual([
      ["strict", "きっちり"],
      ["balanced", "ふつう"],
      ["playful", "ノリ重視"],
    ]);
    // 話し方の段で、冗談やユーモアの次に聞く
    const ids = QUESTION_FLOW.map((f) => f.question.id);
    expect(ids.indexOf("strictness")).toBe(ids.indexOf("humor") + 1);
    expect(advancesOnSelect(strictness)).toBe(true);
    expect(aiReaction(strictness, "playful")).toBe("「ノリ重視」で話すようにします。");
    // 選ばずに「次へ」で進んだときは、ひとことを返さない（既定のふつうで話す）
    expect(aiReaction(strictness, undefined)).toBeNull();
    expect(aiReaction(strictness, [])).toBeNull();
    // 任意なので、続きから始める位置には数えない
    const answered = filledAnswers();
    expect(answered.strictness).toBeUndefined();
    expect(resumeFlowIndex(answered)).toBe(QUESTION_FLOW.length - 1);
    // 迷ったときの段階を書く（選ばないときも「ふつう」。3つの違いはヘルプ。設計判断 256）
    expect(strictness.help).toContain("迷ったら「ふつう」で。");
  });

  it("段を答え終えたら、あなたのAIが3回だけ励ます（基本情報・希望条件・価値観の終わり。設計判断 161）", () => {
    const lastOf = (id: string) =>
      QUESTION_FLOW.findLastIndex((q) => QUESTIONNAIRE[q.stepIndex]?.id === id);
    expect(stepCheer(lastOf("basic"))).toBe(
      "基本情報はここまでです。ありがとうございます！次は、お相手への希望です。",
    );
    expect(stepCheer(lastOf("preferences"))).toBe("半分を過ぎました！次は、あなたの価値観です。");
    // 「半分を過ぎました」がうそにならないこと（設問を足し引きしたら、文言を見直す）
    expect(lastOf("preferences") + 1).toBeGreaterThan(QUESTION_FLOW.length / 2);
    const styleCount = QUESTIONNAIRE.find((step) => step.id === "style")?.questions.length;
    expect(stepCheer(lastOf("values"))).toBe(
      `残りは話し方の${styleCount}問です。もうちょっとです！`,
    );
    // 段の途中と、最後の設問（写真の画面のお礼に任せる）では言わない
    const cheers = QUESTION_FLOW.map((_, i) => stepCheer(i)).filter((text) => text !== null);
    expect(cheers).toHaveLength(3);
    expect(stepCheer(QUESTION_FLOW.length - 1)).toBeNull();
    expect(stepCheer(-1)).toBeNull();
  });

  it("残りの問数は「あと○問」。最後の1問は「最後の質問です！」", () => {
    expect(flowRemainingText(0)).toBe(`あと${QUESTION_FLOW.length - 1}問`);
    expect(flowRemainingText(QUESTION_FLOW.length - 2)).toBe("あと1問");
    expect(flowRemainingText(QUESTION_FLOW.length - 1)).toBe("最後の質問です！");
  });

  it("答え終えたお礼は、問数・お礼・理解度・残りの手続きへの励まし（設計判断 161）", () => {
    expect(questionnaireThanks(92)).toEqual({
      title: `${QUESTION_FLOW.length}問、おつかれさまでした！`,
      lines: [
        "答えてくれて、ありがとうございました。",
        "あなたのAIの理解度は92%です。",
        "あと少しで、あなたのAIができあがります。",
      ],
    });
  });

  it("自己紹介の下書きは、それまでの答えから組み立てる（材料がなければ null）", () => {
    expect(selfIntroDraft({})).toBeNull();
    expect(
      selfIntroDraft({
        occupation: "employee",
        holidays: "weekends",
        interests: ["travel", "gourmet", "art", "music"],
        drinking: "sometimes",
      }),
    ).toBe(
      "会社員として働いています。お休みは土日です。旅行、グルメ・カフェ、アート・美術館が好きです。お酒はときどき飲みます。よろしくお願いします。",
    );
    // 「その他」の仕事は書かない
    expect(selfIntroDraft({ occupation: "other", holidays: "irregular" })).toBe(
      "お休みは不定期です。よろしくお願いします。",
    );
  });

  it("背景のシャボン玉の写真は、お相手に希望する性別で選び、4問ごとに次の組に替える。その他・未回答なら出さない（設計判断 173）", () => {
    expect(BACKDROP_EVERY).toBe(4);
    expect(BACKDROP_BUBBLES).toBe(4);
    expect(backdropNames({}, 0)).toEqual([]);
    expect(backdropNames({ seeking_gender: "other" }, 0)).toEqual([]);
    const female = { seeking_gender: "female" };
    // 1〜4問目は1〜4枚目、5〜8問目は5〜8枚目
    expect(backdropNames(female, 0)).toEqual(BACKDROPS.female.slice(0, 4));
    expect(backdropNames(female, 3)).toEqual(BACKDROPS.female.slice(0, 4));
    expect(backdropNames(female, 4)).toEqual(BACKDROPS.female.slice(4, 8));
    // 一周したら最初に戻る
    expect(backdropNames(female, BACKDROP_EVERY * 2)).toEqual(BACKDROPS.female.slice(0, 4));
    // 男性も8枚そろったので、女性と同じに替わる（設計判断 223）
    expect(BACKDROPS.female).toHaveLength(8);
    expect(BACKDROPS.male).toHaveLength(8);
    const male = { seeking_gender: "male" };
    expect(backdropNames(male, 0)).toEqual(BACKDROPS.male.slice(0, 4));
    expect(backdropNames(male, 4)).toEqual(BACKDROPS.male.slice(4, 8));
    expect(backdropNames(male, BACKDROP_EVERY * 2)).toEqual(BACKDROPS.male.slice(0, 4));
    // 全部の設問を通すと、どの組にも同じ写真は2つ入らず、男女とも全部の写真を見られる
    const slots = Math.ceil(QUESTION_FLOW.length / BACKDROP_EVERY);
    for (const gender of ["female", "male"] as const) {
      const sets = QUESTION_FLOW.map((_, i) => backdropNames({ seeking_gender: gender }, i));
      for (const set of sets) expect(new Set(set).size).toBe(set.length);
      expect(new Set(sets.flat()).size).toBe(
        Math.min(BACKDROPS[gender].length, slots * BACKDROP_BUBBLES),
      );
    }
  });

  it("シャボン玉の場所は、写真の玉が一度に浮かべる数とそろい、どの玉も左か右の一方から置く（設計判断 173）", () => {
    const photos = BACKDROP_BUBBLE_SPOTS.flatMap((spot) =>
      spot.photo === undefined ? [] : [spot.photo],
    );
    expect([...photos].sort()).toEqual(Array.from({ length: BACKDROP_BUBBLES }, (_, i) => i));
    for (const spot of BACKDROP_BUBBLE_SPOTS) {
      expect((spot.left === undefined) !== (spot.right === undefined)).toBe(true);
      expect(spot.top).toBeGreaterThanOrEqual(0);
      expect(spot.top).toBeLessThan(100);
      expect(spot.float).toBeGreaterThan(0);
    }
  });

  it("条件に合う人数は、下限より少なければ出さない", () => {
    expect(matchingCountText(null)).toBeNull();
    expect(matchingCountText(MATCHING_COUNT_MIN - 1)).toBeNull();
    expect(matchingCountText(1234)).toBe("あなたの条件に合う人が、いま1,234人登録しています。");
  });
});

describe("条件に合う人を数える条件（設計判断 136）", () => {
  it("年齢の範囲を生年月日の範囲にする（両端の年齢を含む）", () => {
    expect(birthDateRangeForAges(28, 40, "2026-11-27")).toEqual({
      bornFrom: "1985-11-28",
      bornTo: "1998-11-27",
    });
  });

  it("性別・希望する性別・年齢がそろったときだけ作り、居住地では絞らない（設計判断 146）", () => {
    expect(matchingCountFilter({}, "2026-11-27")).toBeNull();
    expect(
      matchingCountFilter(
        {
          gender: "male",
          seeking_gender: "other",
          partner_age_range: { min: 20, max: 30 },
          partner_prefectures: ["13"],
        },
        "2026-11-27",
      ),
    ).toBeNull();
    expect(
      matchingCountFilter(
        {
          gender: "male",
          seeking_gender: "female",
          partner_age_range: { min: 25, max: 35 },
          partner_prefectures: ["13", "14"],
        },
        "2026-11-27",
      ),
    ).toEqual({
      gender: "female",
      seekingGender: "male",
      bornFrom: "1990-11-28",
      bornTo: "2001-11-27",
    });
  });
});
