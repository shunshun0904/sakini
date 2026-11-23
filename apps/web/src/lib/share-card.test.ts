import { describe, expect, it } from "vitest";
import {
  BUBBLE,
  SHARE_SIZES,
  clampLines,
  layoutBubbles,
  maskNickname,
  myAiLabel,
  siteHost,
  wrapText,
  type Measure,
} from "./share-card";

/** どの文字も幅10とみなす（50なら1行5文字） */
const measure: Measure = (text) => [...text].length * 10;
const FONT = "34px sans-serif";

describe("改行", () => {
  it("幅に収まるように行に分ける", () => {
    expect(wrapText("あいうえおかきくけこさし", 50, FONT, measure)).toEqual([
      "あいうえお",
      "かきくけこ",
      "さし",
    ]);
  });

  it("句読点や閉じかっこは行の先頭に来ないよう、前の行にぶら下げる", () => {
    expect(wrapText("あいうえお、かきく", 50, FONT, measure)).toEqual(["あいうえお、", "かきく"]);
    expect(wrapText("「あいうえ」です", 50, FONT, measure)).toEqual(["「あいうえ」", "です"]);
  });

  it("英単語の途中では切らない", () => {
    // 1行6文字：「coffeeを」は7文字で入らないので、単語の前と後ろで分ける
    expect(wrapText("今日はcoffeeを飲む", 60, FONT, measure)).toEqual([
      "今日は",
      "coffee",
      "を飲む",
    ]);
  });

  it("単語区切りを渡すと、単語の途中では改行しない", () => {
    const words = (text: string) =>
      text === "はじめましてよろしくお願いします"
        ? ["はじめまして", "よろしく", "お願い", "します"]
        : [...text];
    // 1行8文字：「はじめまして」の後ろに「よろしく」は入らないので、次の行へ
    expect(wrapText("はじめましてよろしくお願いします", 80, FONT, measure, words)).toEqual([
      "はじめまして",
      "よろしくお願い",
      "します",
    ]);
  });

  it("1語が1行に入らないときは、その語を1文字ずつに分ける", () => {
    const words = (text: string) => [text];
    expect(wrapText("あいうえおかきくけ", 50, FONT, measure, words)).toEqual([
      "あいうえお",
      "かきくけ",
    ]);
  });

  it("改行はそのまま行を分ける", () => {
    expect(wrapText("あい\nうえ", 50, FONT, measure)).toEqual(["あい", "うえ"]);
  });
});

describe("行数の上限", () => {
  it("上限を超えたら、最後の行を「…」で終える", () => {
    // 1行5文字：「…」を付けても5文字に収まるところまで縮める
    expect(clampLines(["あいうえお", "かきくけこ", "さしすせそ"], 2, 50, FONT, measure)).toEqual([
      "あいうえお",
      "かきくけ…",
    ]);
  });

  it("上限以内ならそのまま", () => {
    expect(clampLines(["あい"], 2, 50, FONT, measure)).toEqual(["あい"]);
  });
});

describe("吹き出しの配置", () => {
  const messages = Array.from({ length: 10 }, (_, i) => ({
    speaker: (i % 2 === 0 ? "a" : "b") as "a" | "b",
    content: "休日はカフェ巡りが好きなんです",
  }));

  it("決まった高さに入るだけ並べ、入らない分は打ち切る", () => {
    const bubbles = layoutBubbles({
      messages,
      maxBubbleWidth: 400,
      areaHeight: 500,
      font: FONT,
      measure,
    });
    const blockHeight = BUBBLE.label + BUBBLE.labelGap + BUBBLE.lineHeight + BUBBLE.paddingY * 2;
    expect(bubbles).toHaveLength(Math.floor((500 + BUBBLE.gap) / (blockHeight + BUBBLE.gap)));
    const last = bubbles.at(-1);
    expect((last?.top ?? 0) + (last?.height ?? 0)).toBeLessThanOrEqual(500);
    expect(bubbles.map((b) => b.speaker).slice(0, 2)).toEqual(["a", "b"]);
  });

  it("高さが足りなくても、最初の2つは入れる", () => {
    expect(
      layoutBubbles({ messages, maxBubbleWidth: 400, areaHeight: 10, font: FONT, measure }),
    ).toHaveLength(2);
  });

  it("吹き出しの幅は、いちばん長い行に合わせる（上限あり）", () => {
    const [short] = layoutBubbles({
      messages: [{ speaker: "a", content: "はい" }],
      maxBubbleWidth: 400,
      areaHeight: 500,
      font: FONT,
      measure,
    });
    expect(short?.width).toBe(20 + BUBBLE.paddingX * 2);
  });
});

describe("ニックネームを伏せる", () => {
  it("本文の中の名前を「○○」にする", () => {
    expect(maskNickname("はじめまして。さくらの代わりにお話しします。", "さくら")).toBe(
      "はじめまして。○○の代わりにお話しします。",
    );
  });

  it("1文字の名前は「さん」「の代わり」の形だけを伏せる", () => {
    expect(maskNickname("凛の代わりに話します。凛さんは凛としています。", "凛")).toBe(
      "○○の代わりに話します。○○さんは凛としています。",
    );
  });

  it("名前がなければそのまま", () => {
    expect(maskNickname("こんにちは", null)).toBe("こんにちは");
  });
});

describe("表示", () => {
  it("ニックネームを載せるかどうか", () => {
    expect(myAiLabel("さくら", true)).toBe("さくらのAI");
    expect(myAiLabel("さくら", false)).toBe("わたしのAI");
    expect(myAiLabel(null, true)).toBe("わたしのAI");
  });

  it("サイトの名前はホスト名だけ", () => {
    expect(siteHost("https://sakini.example")).toBe("sakini.example");
    expect(siteHost("http://localhost:3000")).toBe("localhost:3000");
  });

  it("画像の大きさ", () => {
    expect(SHARE_SIZES.story).toMatchObject({ width: 1080, height: 1920 });
    expect(SHARE_SIZES.post).toMatchObject({ width: 1080, height: 1350 });
  });
});
