import { describe, expect, it } from "vitest";
import { findQuestion } from "../src/questionnaire/definition";
import { PERSONA_STYLE_LABELS, STRICTNESS_DEFAULT, personaStyleLabels } from "../src/persona-style";

describe("personaStyleLabels", () => {
  it("口調・長さ・絵文字・ユーモア・答え方の順に、表示名を並べる", () => {
    expect(
      personaStyleLabels({
        strictness: "playful",
        humor: "high",
        tone: "polite",
        emoji: "none",
        message_length: "short",
      }),
    ).toEqual(["丁寧語", "短め", "絵文字なし", "冗談好き", "ノリ重視で答える"]);
  });

  it("知らない値や、文字でない値は出さない（答え方だけは、AI が使う既定の段階を出す）", () => {
    expect(personaStyleLabels({ tone: "shouting", emoji: 3, interests: ["travel"] })).toEqual([
      "ふつうに答える",
    ]);
    expect(personaStyleLabels({ tone: "toString", strictness: "constructor" })).toEqual([
      "ふつうに答える",
    ]);
  });

  it("答え方を選んでいない人物像は、既定のふつうで話すので「ふつうに答える」と出す（設計判断 226）", () => {
    expect(STRICTNESS_DEFAULT).toBe("balanced");
    expect(personaStyleLabels({ tone: "casual" })).toEqual(["くだけた口調", "ふつうに答える"]);
    expect(personaStyleLabels({ tone: "casual", strictness: "strict" })).toEqual([
      "くだけた口調",
      "きっちり答える",
    ]);
  });

  it("表示名の値は、質問票の「話し方」の設問の選択肢とそろっている", () => {
    for (const [id, labels] of Object.entries(PERSONA_STYLE_LABELS)) {
      const question = findQuestion(id);
      expect(question?.type).toBe("single");
      if (question?.type !== "single") continue;
      expect(Object.keys(labels)).toEqual(question.options.map((o) => o.value));
    }
  });
});
