import { describe, expect, it } from "vitest";
import { PLAN_ROWS } from "../src/billing";
import { WORD_JOINER, joinWithinPhrases, splitPhrases } from "../src/phrases";
import { ALL_QUESTIONS } from "../src/questionnaire/definition";

/** 質問票の選択肢の文言（すべて） */
function choiceLabels(): string[] {
  const labels: string[] = [];
  for (const q of ALL_QUESTIONS) {
    if (q.type === "single" || q.type === "multi") labels.push(...q.options.map((o) => o.label));
    if (q.type === "boolean") labels.push(q.trueLabel, q.falseLabel);
  }
  return labels;
}

describe("短い文言を改行してよい区切りで分ける（設計判断 186）", () => {
  it("分けたまとまりをつなぐと元に戻り、空のまとまりはない", () => {
    const labels = [...choiceLabels(), ...PLAN_ROWS.map((r) => r.label)];
    expect(labels.length).toBeGreaterThan(50);
    for (const label of labels) {
      const phrases = splitPhrases(label);
      expect(phrases.join("")).toBe(label);
      expect(phrases.every((p) => p.length > 0)).toBe(true);
    }
    expect(splitPhrases("")).toEqual([]);
  });

  it("中黒・読点の後ろで分け、語の途中では分けない", () => {
    expect(splitPhrases("グルメ・カフェ")).toEqual(["グルメ・", "カフェ"]);
    expect(splitPhrases("投資・資産運用")).toEqual(["投資・", "資産運用"]);
    expect(splitPhrases("いいね・本マッチング")).toEqual(["いいね・", "本マッチング"]);
    expect(splitPhrases("自己紹介と話し方、サンプル会話")).toEqual([
      "自己紹介と",
      "話し方、",
      "サンプル会話",
    ]);
    for (const word of [
      "アウトドア",
      "ファッション",
      "スポーツ観戦",
      "ボランティア",
      "AIマッチング",
    ]) {
      expect(splitPhrases(word)).toEqual([word]);
    }
  });

  it("助詞の後ろで分ける（ボタン・表の見出し）", () => {
    expect(splitPhrases("リンクをコピー")).toEqual(["リンクを", "コピー"]);
    expect(splitPhrases("友だちに送る")).toEqual(["友だちに", "送る"]);
    expect(splitPhrases("ログイン用のリンクを送る")).toEqual(["ログイン用の", "リンクを", "送る"]);
    expect(splitPhrases("あなたのAIのサンプル会話をシェアする")).toEqual([
      "あなたの",
      "AIの",
      "サンプル会話を",
      "シェアする",
    ]);
    expect(splitPhrases("届いたメッセージの件数")).toEqual(["届いた", "メッセージの", "件数"]);
    expect(splitPhrases("商品代金以外に必要な料金")).toEqual(["商品代金以外に", "必要な", "料金"]);
  });

  it("送りがな・接頭の「お」「ご」・数と単位は語から離さない", () => {
    expect(splitPhrases("話し合って決めたい")).toEqual(["話し合って", "決めたい"]);
    expect(splitPhrases("あなたのAIの確認・作り直し")).toEqual([
      "あなたの",
      "AIの",
      "確認・",
      "作り直し",
    ]);
    expect(splitPhrases("メール通知・お休み・ログアウト・退会")).toEqual([
      "メール通知・",
      "お休み・",
      "ログアウト・",
      "退会",
    ]);
    expect(splitPhrases("あなたのお相手")).toEqual(["あなたの", "お相手"]);
    expect(splitPhrases("使った1か月無料")).toEqual(["使った", "1か月無料"]);
    expect(splitPhrases("2〜3日に1回くらい")).toEqual(["2〜3日に", "1回くらい"]);
    expect(splitPhrases("その他")).toEqual(["その他"]);
  });

  it("かっこは中身ごと前後の語と分け、閉じかっこに続く助詞は離さない", () => {
    expect(splitPhrases("専門職（医療・法律・士業など）")).toEqual([
      "専門職",
      "（医療・",
      "法律・",
      "士業など）",
    ]);
    expect(splitPhrases("プロフィール（質問票）と写真の編集")).toEqual([
      "プロフィール",
      "（質問票）と",
      "写真の",
      "編集",
    ]);
    expect(splitPhrases("月額1,480円（税込）")).toEqual(["月額1,480円", "（税込）"]);
  });

  it("空白は前のまとまりに付けて、その後ろで分ける", () => {
    expect(splitPhrases("Google Play")).toEqual(["Google ", "Play"]);
  });

  it("アプリ用：まとまりの中の文字の間に WORD JOINER を入れ、まとまりの間には入れない", () => {
    const show = (text: string) => joinWithinPhrases(text).replaceAll(WORD_JOINER, "+");
    expect(show("リンクをコピー")).toBe("リ+ン+ク+をコ+ピ+ー");
    expect(show("グルメ・カフェ")).toBe("グ+ル+メ+・カ+フ+ェ");
    // 英字の語の中には入れず、英字と漢字・かなの間には入れる
    expect(show("あなたのAIのサンプル会話")).toBe("あ+な+た+のAI+のサ+ン+プ+ル+会+話");
    expect(show("使った1か月無料")).toBe("使+っ+た1+か+月+無+料");
    // 空白の隣には入れない
    expect(show("Google Play")).toBe("Google Play");
    expect(show("月額　980円")).toBe("月+額　980+円");
    // 前の文字と組になる文字（結合する濁点・異体字セレクタ）の前には入れない
    expect(show("か\u3099きを見る")).toBe("か\u3099+き+を見+る");
    expect(show("葛\u{E0100}城の写真")).toBe("葛\u{E0100}+城+の写+真");
    // 入れた文字を除くと元に戻る。1文字と空は、そのまま
    for (const label of [...choiceLabels(), ...PLAN_ROWS.map((r) => r.label)]) {
      expect(joinWithinPhrases(label).replaceAll(WORD_JOINER, "")).toBe(label);
    }
    // まとまりが1つだけなら、そのまま（「ログアウト」「通報する」）
    expect(joinWithinPhrases("ログアウト")).toBe("ログアウト");
    expect(joinWithinPhrases("通報する")).toBe("通報する");
    expect(joinWithinPhrases("は")).toBe("は");
    expect(joinWithinPhrases("")).toBe("");
  });
});
