import { describe, expect, it } from "vitest";
import {
  ALL_QUESTIONS,
  MEANINGLESS_ANSWER_TEXT,
  isMeaninglessText,
  selfIntroDraft,
  type Question,
} from "../src";

/** 選ぶ設問の選択肢の値 */
function optionValues(id: string): string[] {
  const question: Question | undefined = ALL_QUESTIONS.find((q) => q.id === id);
  return question && "options" in question ? question.options.map((o) => o.value) : [];
}

describe("意味のない答えを見分ける（設計判断 163）", () => {
  it.each([
    ["同じ文字のくり返し", "ああああああああああああ"],
    ["笑いの w のくり返し（全角も）", "ｗｗｗｗｗ"],
    ["短いまとまりのくり返し", "あいあいあいあい"],
    ["言葉のくり返し", "ほげほげほげ"],
    ["文のくり返し", "ありがとうありがとう"],
    ["同じ文字を重ねたくり返し", "ああいいああいいああいい"],
    ["数字の連番", "123456789"],
    ["全角の数字", "０１２３４"],
    ["逆の連番", "987654"],
    ["五十音の並び", "あいうえおかきくけこ"],
    ["区切った五十音", "ア、イ、ウ、エ、オ"],
    ["半角カナの五十音", "ｱｲｳｴｵ"],
    ["アルファベットの並び", "abcdef"],
    ["キーボードの並び", "qwerty"],
    ["キーボードの並び（2段目）", "asdfgh"],
    ["漢数字の並び", "一二三四五"],
    ["記号だけ", "！！！！"],
    ["点だけ", "・・・"],
    ["長音だけ", "ーーーー"],
    ["絵文字だけ", "😀😀😀"],
    ["数字だけ", "777"],
    ["数字と記号だけ", "2024-01-01"],
    ["使っている文字が少ない", "あああいいいううう"],
    ["文の後ろの水増し", "よろしくお願いします。あああああああああああああああ"],
  ])("はじく：%s（%s）", (_, value) => {
    expect(isMeaninglessText(value)).toBe(true);
  });

  it.each([
    ["ニックネーム", "ひより"],
    ["同じ音を重ねた名前", "もも"],
    ["同じ音を3つ重ねた名前", "ももも"],
    ["くり返しの名前", "ぴょんぴょん"],
    ["2文字のくり返しの名前", "ゆうゆう"],
    ["短い英字の名前", "Ken"],
    ["記号で飾った名前", "✿はな✿"],
    ["五十音の頭の3文字", "あいう"],
    ["数字の入った名前", "ゆう24"],
    ["任意の設問の短い答え", "なし"],
    ["話したくない話題", "政治"],
    ["譲れない条件", "喫煙者NG"],
    ["数字の入った条件", "170cm以上"],
    [
      "ふつうの自己紹介",
      "都内でデザインの仕事をしています。休日はカフェ巡りや美術館に行くことが多いです。",
    ],
    ["びっくりの記号を重ねた文", "よろしくお願いします！！！！！！！！！！"],
    ["区切りの線を入れた文", "ーーーーーーーーーー\n趣味はカフェ巡りです\nーーーーーーーーーー"],
    ["w を添えた文", "よろしくですｗｗｗ"],
    ["空の答え（未回答として、別に扱う）", "   "],
  ])("通す：%s（%s）", (_, value) => {
    expect(isMeaninglessText(value)).toBe(false);
  });

  it("答えから作る自己紹介の下書きは、どの選び方でもはじかない", () => {
    const occupations = optionValues("occupation");
    const holidays = optionValues("holidays");
    expect(occupations.length).toBeGreaterThan(0);
    expect(holidays.length).toBeGreaterThan(0);
    for (const occupation of occupations) {
      for (const holiday of holidays) {
        const draft = selfIntroDraft({
          occupation,
          holidays: holiday,
          interests: optionValues("interests").slice(0, 3),
          drinking: optionValues("drinking")[0] ?? "",
        });
        expect(draft === null || !isMeaninglessText(draft)).toBe(true);
      }
    }
  });

  it("文言は強く言い切らず、あなたのAIのために書き直してもらう形にする", () => {
    expect(MEANINGLESS_ANSWER_TEXT).not.toMatch(/無効|正しく/);
    expect(MEANINGLESS_ANSWER_TEXT).toContain("あなたのAI");
  });
});
