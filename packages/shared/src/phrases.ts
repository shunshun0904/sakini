/**
 * 短い日本語の文言（ボタン・選択肢・表の見出しなど）を、改行してよい区切りで分ける（設計判断 186）。
 *
 * 日本語は、何もしないと語の途中（「リンクをコ／ピー」「グルメ・カフ／ェ」）でも改行される。
 * ここで分けたまとまり（文節に近い）の中では改行せず、まとまりの間でだけ改行するように、
 * Web は <wbr> と word-break: keep-all、アプリは文字の間に WORD JOINER を入れて使う。
 *
 * 形態素解析はせず、文字の種類（漢字・ひらがな・カタカナ・英数字・記号）と、助詞の並びで決める。
 * 短い文言向けで、長い文章には使わない。分けたまとまりをつなぐと、元の文字列に戻る。
 */

type CharClass =
  | "kanji"
  | "hiragana"
  | "katakana"
  | "other" // 英数字・絵文字など（漢字・カタカナと同じく、中身の文字として扱う）
  | "open" // 開きかっこ。後ろの語に付ける
  | "closeBracket" // 閉じかっこ。前の語に付け、続く助詞（「（質問票）と」）も離さない
  | "punct" // 句読点・中黒など。前の語に付け、後ろで分ける
  | "space";

const OPEN = new Set([..."「『（(［[【〔〈《｛{“‘＜"]);
const CLOSE_BRACKETS = new Set([..."」』）)］]】〕〉》｝}”’＞"]);
const PUNCTUATION = new Set([..."、。，．・：；！？!?…‥／/"]);

/** 中身の文字（漢字・カタカナなど）のあとに1文字だけ続くとき、助詞とみなして後ろで分けるひらがな */
const PARTICLES = new Set([..."のをにがはでとへもやな"]);

/** 語の頭に付くひらがな（お休み・ご利用）。後ろの語から離さない */
const PREFIXES = new Set(["お", "ご"]);

function classOf(char: string, previous: CharClass | null): CharClass {
  const code = char.codePointAt(0) ?? 0;
  if (/\s/.test(char)) return "space";
  if (OPEN.has(char)) return "open";
  if (CLOSE_BRACKETS.has(char)) return "closeBracket";
  if (PUNCTUATION.has(char)) return "punct";
  // 長音（ー・ｰ）は前の文字と同じ種類にする（「すごーい」「メール」）
  if (char === "ー" || char === "ｰ") {
    return previous === "hiragana" || previous === "katakana" ? previous : "katakana";
  }
  if ((code >= 0x3041 && code <= 0x3096) || (code >= 0x309d && code <= 0x309f)) {
    return "hiragana";
  }
  if (
    (code >= 0x30a1 && code <= 0x30fa) ||
    (code >= 0x30fd && code <= 0x30ff) ||
    (code >= 0x31f0 && code <= 0x31ff) ||
    (code >= 0xff66 && code <= 0xff9f)
  ) {
    return "katakana";
  }
  if (
    (code >= 0x4e00 && code <= 0x9fff) ||
    (code >= 0x3400 && code <= 0x4dbf) ||
    (code >= 0xf900 && code <= 0xfaff) ||
    (code >= 0x20000 && code <= 0x3ffff) ||
    code === 0x3005 || // 々
    code === 0x3006 || // 〆
    code === 0x3007 // 〇
  ) {
    return "kanji";
  }
  return "other";
}

function isContent(c: CharClass): boolean {
  return c === "kanji" || c === "katakana" || c === "other";
}

/**
 * 短い日本語の文言を、改行してよい区切りで分ける。
 * 例：「リンクをコピー」→「リンクを」「コピー」、「グルメ・カフェ」→「グルメ・」「カフェ」、
 * 「ログイン用のリンクを送る」→「ログイン用の」「リンクを」「送る」
 */
export function splitPhrases(text: string): string[] {
  const chars = [...text];
  if (chars.length === 0) return [];
  const classes: CharClass[] = [];
  for (const char of chars) classes.push(classOf(char, classes[classes.length - 1] ?? null));

  // 区切りの位置（i の文字の前で分ける）
  const breaks = new Set<number>();
  let phraseStart = 0;
  const markBreak = (i: number) => {
    breaks.add(i);
    phraseStart = i;
  };

  for (let i = 1; i < chars.length; i++) {
    const prev = classes[i - 1]!;
    const cur = classes[i]!;

    // 空白・閉じかっこ・句読点は前のまとまりに付ける（行の頭に来ないように）
    if (cur === "space" || cur === "closeBracket" || cur === "punct") continue;
    // 空白・句読点の後ろで分ける
    if (prev === "space" || prev === "punct") {
      markBreak(i);
      continue;
    }
    // 開きかっこは後ろの語に付ける
    if (prev === "open") continue;
    if (cur === "open") {
      markBreak(i);
      continue;
    }
    // 閉じかっこの後ろは、助詞（ひらがな）なら付け、そうでなければ分ける
    if (prev === "closeBracket") {
      if (cur !== "hiragana") markBreak(i);
      continue;
    }
    // ひらがなは前に付ける（助詞・送りがな）。中身の文字どうし（漢字・カタカナ・英数字）も分けない
    if (cur === "hiragana" || prev !== "hiragana") continue;

    // ここからは「ひらがなの並び → 中身の文字」の境目。ひらがなの並びを見て分けるかを決める
    let runStart = i - 1;
    while (runStart > phraseStart && classes[runStart - 1] === "hiragana") runStart--;
    const run = chars.slice(runStart, i).join("");
    const before = runStart > phraseStart ? classes[runStart - 1]! : null;

    // 「あなたのお相手」「AIのご案内」：最後の「お」「ご」は後ろの語の頭なので、その前で分ける
    if (run.length >= 2 && PREFIXES.has(run.slice(-1)) && PARTICLES.has(run.slice(-2, -1))) {
      markBreak(i - 1);
      continue;
    }
    if (before === null || !(isContent(before) || before === "closeBracket")) {
      // まとまりの頭からひらがなが続いた。3文字以上（「あなたの」「すぐにでも」）なら分ける。
      // 2文字まで（「その他」「いい人」「お休み」）は後ろの語から離さない
      if (run.length >= 3) markBreak(i);
      continue;
    }
    // 中身の文字の後ろのひらがな：2文字以上（「届いた」「話し合って」）か、1文字の助詞（「リンクを」）なら分ける。
    // 1文字の送りがな（「話し方」「作り直し」「申し込み」）や「1か月」は分けない
    if (run.length >= 2 || PARTICLES.has(run)) markBreak(i);
  }

  const phrases: string[] = [];
  let start = 0;
  for (let i = 1; i <= chars.length; i++) {
    if (i === chars.length || breaks.has(i)) {
      phrases.push(chars.slice(start, i).join(""));
      start = i;
    }
  }
  return phrases;
}

/** WORD JOINER（U+2060）。幅がなく、前後で改行させない文字 */
export const WORD_JOINER = "⁠";

/** 漢字・かな・全角の記号など（何もしなければ、この文字の前後で改行されうる） */
function isCjk(char: string): boolean {
  const code = char.codePointAt(0) ?? 0;
  return (
    (code >= 0x2e80 && code <= 0x9fff) ||
    (code >= 0xf900 && code <= 0xfaff) ||
    (code >= 0xfe30 && code <= 0xfe4f) ||
    (code >= 0xff00 && code <= 0xffef) ||
    (code >= 0x20000 && code <= 0x3ffff)
  );
}

/** 前の文字と組になって1字に見える文字（結合する濁点・異体字セレクタ・ゼロ幅接合子・肌の色など） */
function isCombining(char: string): boolean {
  const code = char.codePointAt(0) ?? 0;
  return (
    (code >= 0x0300 && code <= 0x036f) ||
    (code >= 0x1ab0 && code <= 0x1aff) ||
    (code >= 0x1dc0 && code <= 0x1dff) ||
    (code >= 0x20d0 && code <= 0x20ff) ||
    code === 0x200c ||
    code === 0x200d ||
    code === 0x3099 ||
    code === 0x309a ||
    (code >= 0xfe00 && code <= 0xfe0f) ||
    (code >= 0xfe20 && code <= 0xfe2f) ||
    (code >= 0x1f3fb && code <= 0x1f3ff) ||
    (code >= 0xe0100 && code <= 0xe01ef)
  );
}

/**
 * まとまり（splitPhrases）の中の文字の間に WORD JOINER を入れ、まとまりの間でだけ改行されるようにする
 * （アプリ用。React Native の文字には <wbr> と keep-all がないため。設計判断 186）。
 * WORD JOINER の前後では改行しない（Unicode の改行の規則 UAX #14 の LB11）。漢字・かなの隣にだけ入れ
 * （英字の語の中は、もともと改行しない）、空白の隣と、前の文字と組になる文字の前には入れない。
 * まとまりが1つだけの文言は、そのまま返す（入らない幅では、どのみち語の途中で折り返すため）。
 * 1つのまとまりも入らない幅では、端末が語の途中で折り返す（はみ出さない）
 */
export function joinWithinPhrases(text: string): string {
  const phrases = splitPhrases(text);
  if (phrases.length <= 1) return text;
  return phrases
    .map((phrase) => {
      const chars = [...phrase];
      let joined = chars[0] ?? "";
      for (let i = 1; i < chars.length; i++) {
        const previous = chars[i - 1]!;
        const char = chars[i]!;
        const join =
          (isCjk(previous) || isCjk(char)) &&
          !/\s/.test(previous) &&
          !/\s/.test(char) &&
          !isCombining(char) &&
          previous !== "‍";
        joined += join ? WORD_JOINER + char : char;
      }
      return joined;
    })
    .join("");
}
