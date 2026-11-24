import { describe, expect, it } from "vitest";
import { personaStyleLabels } from "../src/persona-style";

describe("personaStyleLabels", () => {
  it("口調・長さ・絵文字・ユーモアの順に、表示名を並べる", () => {
    expect(
      personaStyleLabels({ humor: "high", tone: "polite", emoji: "none", message_length: "short" }),
    ).toEqual(["丁寧語", "短め", "絵文字なし", "冗談好き"]);
  });

  it("知らない値や、文字でない値は出さない", () => {
    expect(personaStyleLabels({ tone: "shouting", emoji: 3, interests: ["travel"] })).toEqual([]);
  });
});
