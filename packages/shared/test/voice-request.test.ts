import { describe, expect, it } from "vitest";
import {
  toggleVoiceRequestChoice,
  VOICE_REQUEST_CHOICES,
  VOICE_REQUEST_TEXT,
  voiceRequestSchema,
} from "../src";

const base = { sessionId: "3f1b6a52-7c1e-4a37-9a55-0d8f5a0c1b11", turn: 3 };
const parse = (request: string) => voiceRequestSchema.safeParse({ ...base, request });

describe("「私らしくない」（設計判断 251）", () => {
  it("改行と続いた空白をまとめ、60字まで受け付ける", () => {
    expect(parse("  もう少し\n くだけて話して ").data?.request).toBe("もう少し くだけて話して");
    expect(parse("ゆっくり話してほしい。".repeat(6)).success).toBe(false);
  });

  it("空と、意味のない入力は断る", () => {
    expect(parse("   ").error?.issues[0]?.message).toBe(VOICE_REQUEST_TEXT.empty);
    expect(parse("ああああああああ").success).toBe(false);
  });

  it("読み上げの名前には、発言の始めだけを入れる", () => {
    expect(VOICE_REQUEST_TEXT.openLabel("あ".repeat(30))).toBe(
      `「${"あ".repeat(20)}…」は私らしくない`,
    );
  });
});

describe("「私らしくない」の選ぶだけのボタン（設計判断 260）", () => {
  const [casual, polite, lessEmoji, moreEmoji, lessQuestions] = VOICE_REQUEST_CHOICES;

  it("押すと文が入り、もう一度押すと外れる", () => {
    const once = toggleVoiceRequestChoice("", casual);
    expect(once).toBe("もっとくだけて話してほしい。");
    expect(toggleVoiceRequestChoice(once ?? "", casual)).toBe("");
  });

  it("口調・絵文字は、どちらか1つだけを選べる", () => {
    expect(toggleVoiceRequestChoice(casual.request, polite)).toBe(polite.request);
    expect(toggleVoiceRequestChoice(`${lessEmoji.request}${casual.request}`, moreEmoji)).toBe(
      `${casual.request}${moreEmoji.request}`,
    );
  });

  it("口調・絵文字・質問を1つずつ選んでも、どの組も字数に収まり、受け付けられる", () => {
    for (const tone of [casual, polite]) {
      for (const emoji of [lessEmoji, moreEmoji]) {
        const text = [tone, emoji, lessQuestions].reduce(
          (current, choice) => toggleVoiceRequestChoice(current, choice) ?? "",
          "",
        );
        expect(text).toBe(`${tone.request}${emoji.request}${lessQuestions.request}`);
        expect(parse(text).data?.request).toBe(text);
      }
    }
  });

  it("自分で書いた文は消さずに後ろへ足し、字数を超えるときは足さない", () => {
    expect(toggleVoiceRequestChoice("語尾に「ね」をつけて", casual)).toBe(
      `語尾に「ね」をつけて。${casual.request}`,
    );
    expect(toggleVoiceRequestChoice("あ".repeat(50), casual)).toBeNull();
  });
});
