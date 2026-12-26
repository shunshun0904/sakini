/*
 * 日本語の文を、読みやすい所で折り返す。
 * CSS の word-break: keep-all と組み合わせ、ここで入れた印（幅のない空白）と読点・句点だけで行を替える。
 */
const HIRAGANA = /[ぁ-ん]/;
const HEAD = /[\u4e00-\u9fff々ァ-ヴA-Za-z0-9]/;

/** 折り返してよい所に印を入れる：かなの後に漢字・カタカナ・英数字が来る所の前（「お会い」「ご連絡」の頭は離さない） */
export function phrases(text) {
  let out = "";
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    const before = text[i - 1] ?? "";
    const polite = /[おご]/.test(c) && /[\u4e00-\u9fff]/.test(text[i + 1] ?? "");
    const starts = polite
      ? HIRAGANA.test(before)
      : HEAD.test(c) && HIRAGANA.test(before) && !joined(text, i);
    if (starts || before === "・") out += "\u200b";
    out += c;
  }
  return out;
}

/** 前の字と離さない所：「お会い」「ご連絡」の頭と、「過ごし方」「話し方」 */
const joined = (text, i) =>
  (/[おご]/.test(text[i - 1]) && /[\u4e00-\u9fff]/.test(text[i])) ||
  text.slice(i - 1, i + 1) === "し方";

/** 文ごとに分ける */
export const sentences = (text) =>
  (text.match(/[^。！？!?]+[。！？!?」』）)]*/g) ?? [text]).map((s) => s.trim()).filter(Boolean);
