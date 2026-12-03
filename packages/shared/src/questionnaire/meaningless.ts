/**
 * 意味のない答えを見分ける（質問票の文章の答え。設計判断 163）。
 * 同じ文字のくり返し（ああああ・wwww）、短いまとまりのくり返し（あいあいあい・123123）、
 * 連番や五十音・アルファベット・キーボードの並び（12345・あいうえお・abcde・qwerty）、
 * 記号や絵文字だけ、数字だけの答えは、あなたのAIの材料にならないので、書き直してもらう。
 * 答え全体を見て決める。ただし、文章の途中で同じ文字が10個以上続くもの（文字数の水増し）もはじく。
 * 「もも」「なな」「ももも」のような名前や、「なし」「政治」のような短い答えは通す
 */

/** 意味のない答えのときに出す文言（Web・アプリ・サーバーで同じ。強く言い切らない。オーナーの判断） */
export const MEANINGLESS_ANSWER_TEXT =
  "うまく読み取れませんでした。あなたのAIがあなたらしく話せるよう、ふだんの言葉で書いてみてください。";

/** 文章の途中でも、同じ文字がこれだけ続いたらはじく（「よろしくお願いします。ああああ…」） */
const MAX_RUN = 10;

/** 連番や並びとみなす長さ（「あいう」「abc」は名前にもあるので通す） */
const MIN_SEQUENCE = 4;

/** 連番・五十音・アルファベット・キーボードの並び（逆の順も見る。数字は 9 から 0 へ続く分も） */
const SEQUENCES = [
  "01234567890123456789",
  "abcdefghijklmnopqrstuvwxyz",
  "qwertyuiop",
  "asdfghjkl",
  "zxcvbnm",
  "あいうえおかきくけこさしすせそたちつてとなにぬねのはひふへほまみむめもやゆよらりるれろわをん",
  "アイウエオカキクケコサシスセソタチツテトナニヌネノハヒフヘホマミムメモヤユヨラリルレロワヲン",
  "一二三四五六七八九十",
].flatMap((s) => [s, [...s].reverse().join("")]);

/**
 * 全角の英数字を半角に、半角のカナを全角にそろえる（ＡＢＣ・１２３・ｱｲｳ も同じに見る）。
 * normalize がない環境では、そのまま見る（サーバーでは必ずそろえて確かめる）
 */
function fold(value: string): string {
  try {
    return value.normalize("NFKC");
  } catch {
    return value;
  }
}

/** 文字や数字か（記号・絵文字・長音の「ー」は数えない） */
function isWordChar(ch: string): boolean {
  return ch !== "ー" && /[\p{L}\p{N}]/u.test(ch);
}

/** 短いまとまりのくり返しか。1文字は4回、2〜3文字は3回、4〜10文字は2回から（「ぴょんぴょん」は通す） */
function isRepetition(chars: readonly string[]): boolean {
  const n = chars.length;
  for (let unit = 1; unit <= 10 && unit < n; unit++) {
    const times = unit === 1 ? 4 : unit <= 3 ? 3 : 2;
    if (n < unit * times) continue;
    if (chars.every((ch, i) => ch === chars[i % unit])) return true;
  }
  return false;
}

/** 同じ文字が続く、いちばん長い数 */
function longestRun(chars: readonly string[]): number {
  let longest = 0;
  let run = 0;
  chars.forEach((ch, i) => {
    run = ch === chars[i - 1] ? run + 1 : 1;
    longest = Math.max(longest, run);
  });
  return longest;
}

/**
 * 意味のない答えか。空の答えは「未回答」なので、ここでは意味のない答えにしない
 * （必須かどうかは、文字数の検証で見る）
 */
export function isMeaninglessText(value: string): boolean {
  const text = fold(value).toLowerCase().replace(/\s+/gu, "");
  if (text === "") return false;
  const chars = [...text].filter(isWordChar);
  // 記号・絵文字だけ、数字だけ
  if (chars.length === 0) return true;
  if (chars.every((ch) => /\p{N}/u.test(ch))) return true;
  // 同じ文字の続きは1文字にまとめても見る（「ああいいうう」→「あいう」）
  const squeezed = chars.filter((ch, i) => ch !== chars[i - 1]);
  if (isRepetition(chars) || (squeezed.length > 1 && isRepetition(squeezed))) return true;
  if (squeezed.length >= MIN_SEQUENCE) {
    const joined = squeezed.join("");
    if (SEQUENCES.some((s) => s.includes(joined))) return true;
  }
  // 8文字以上あるのに、使っている文字が3種類以下（「あああいいいううう」）
  if (chars.length >= 8 && new Set(chars).size <= 3) return true;
  return longestRun(chars) >= MAX_RUN;
}
