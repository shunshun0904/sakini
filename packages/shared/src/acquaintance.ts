/**
 * 知り合いを避ける（設計判断 207。Web とアプリで共通の定義と文言）。
 * 会社・団体（勤務先・取引先など）と学校の名前を、あわせて5つまで登録できる。同じ名前を登録した人どうしは、
 * 毎晩のAIマッチング・さがすの一覧・さがすで選んだお相手との会話で、お相手にしない（次の夜の日次バッチから）。
 * 名前は、Web のサーバーがここのならし方で表記の揺れをならし、鍵付きの符号（HMAC-SHA256）にしてから DB に残す
 * （apps/web/src/lib/acquaintance-keys.ts）。名前そのものは、どこにも残さない（本人にも見せられない）。
 * 同じ名前の人がいるか・何人いるかは、本人にも伝えない（ほかの人の勤務先や学校を確かめる手段にしない）
 */

/** 登録の種類。workplace：会社・団体（勤務先・取引先など）、school：学校。照らし合わせには使わない */
export const ACQUAINTANCE_KINDS = ["workplace", "school"] as const;
export type AcquaintanceKind = (typeof ACQUAINTANCE_KINDS)[number];

/** 登録できる数（種類をあわせて。DB 関数 add_acquaintance_key と同じ） */
export const ACQUAINTANCE_MAX = 5;

/** 名前の欄の長さの上限（文字） */
export const ACQUAINTANCE_NAME_MAX_LENGTH = 100;

/** ならしたあとの名前の短さの下限（文字）。1文字の名前は、関係のない人とまで重なってしまう */
export const ACQUAINTANCE_NAME_MIN_LENGTH = 2;

/**
 * 符号の版。ならし方（下の一覧や手順）を変えると、同じ名前でも符号が変わり、それまでの登録と重ならなくなる。
 * ならし方を変えるときは版を上げ、前の版の登録をどうするか（登録し直してもらうなど）を決めてから出す
 */
export const ACQUAINTANCE_KEY_VERSION = "org:v1";

/**
 * 名前によく使う旧字体・異体字を、ふだんの字にそろえる（左の字を右の字に。髙島屋・山﨑 など）。
 * 年齢確認の氏名のならし方（apps/web/src/lib/identity-keys.ts）と同じ字の組で始めるが、符号の版が別なので、
 * それぞれ別に固定する（片方だけ直しても、もう片方の符号は変わらない）
 */
const KANJI_VARIANT_PAIRS =
  "髙高 﨑崎 嵜崎 邊辺 邉辺 濵浜 濱浜 澤沢 齋斎 齊斉 國国 廣広 櫻桜 眞真 嶋島 嶌島 冨富 德徳 惠恵 榮栄 " +
  "實実 壽寿 藏蔵 淺浅 瀨瀬 增増 黑黒 曾曽 槇槙 舘館 峯峰 龍竜 檜桧 萬万 與与 豐豊 圓円 會会 條条 學学 " +
  "來来 禮礼 亞亜 彌弥 寬寛 逹達 顯顕 聰聡 經経 繼継 將将 晉晋 穗穂 淵渕 邨村 莊荘 舩船 鐵鉄 槗橋 𠮷吉";

const KANJI_VARIANTS = new Map(
  KANJI_VARIANT_PAIRS.split(" ").map((pair) => {
    const [from = "", to = ""] = Array.from(pair);
    return [from, to] as const;
  }),
);

/**
 * 外す法人の種類（付けても付けなくても同じ名前にする）。長いものから外す（「医療法人社団」を「医療法人」より先に）。
 * 括弧の略記（（株）・㈱ など）は、全角・半角をそろえたあとの形（(株)）で書く
 */
const LEGAL_FORMS = [
  "株式会社",
  "有限会社",
  "合同会社",
  "合資会社",
  "合名会社",
  "相互会社",
  "一般社団法人",
  "一般財団法人",
  "公益社団法人",
  "公益財団法人",
  "社団法人",
  "財団法人",
  "特定非営利活動法人",
  "npo法人",
  "社会福祉法人",
  "医療法人社団",
  "医療法人財団",
  "医療法人",
  "学校法人",
  "宗教法人",
  "独立行政法人",
  "地方独立行政法人",
  "国立研究開発法人",
  "国立大学法人",
  "公立大学法人",
  "(株)",
  "(有)",
  "(同)",
  "(合)",
  "(資)",
  "(名)",
  "(社)",
  "(財)",
  "(医)",
  "(学)",
  "(福)",
  "(宗)",
  "(特非)",
  "(独)",
  "(一社)",
  "(一財)",
  "(公社)",
  "(公財)",
].sort((a, b) => b.length - a.length);

/** 英語の名前の終わりに付く法人の種類（Inc.・Co., Ltd. など。終わりに続くものだけを外す） */
const TRAILING_LATIN_LEGAL_FORMS =
  /(?:[\s,.]*\b(?:co|ltd|limited|inc|incorporated|corp|corporation|company|llc|plc|gmbh|kk|k\.k|l\.l\.c)\b\.?)+[\s,.]*$/u;

/** 学校の名前の、よく使う言い換え（どちらで入れても同じ名前にする。長いものから） */
const SCHOOL_SYNONYMS: readonly (readonly [string, string])[] = [
  ["高等専門学校", "高専"],
  ["高等学校", "高校"],
  ["中学校", "中学"],
  ["小学校", "小学"],
  ["短期大学", "短大"],
  ["付属", "附属"],
];

/** 文字（\p{L}）・文字に付く記号（濁点など。\p{M}）・数字（\p{N}）だけを残す（長音の「ー」は文字として残る） */
const NAME_CHAR = /^[\p{L}\p{M}\p{N}]$/u;

/** 全角と半角、互換の字をそろえる（normalize がない環境では、そのまま。符号はサーバーで必ずそろえて作る） */
function fold(value: string): string {
  try {
    return value.normalize("NFKD").replace(/[̀-ͯ]/g, "").normalize("NFKC");
  } catch {
    return value;
  }
}

/**
 * 会社・団体と学校の名前の、表記の揺れをならす（符号を作る前の形。版は ACQUAINTANCE_KEY_VERSION）。
 * - 全角と半角（ＡＢＣ・ｱｲｳ）、互換の字（㈱・㍿ など）をそろえ（NFKC）、アクセント記号と異体字セレクタを外す
 * - 大文字と小文字、ひらがなとカタカナ（ヶ・ヵ は ケ・カ）、「々」、名前によく使う旧字体をそろえる
 * - 法人の種類（株式会社・（株）・一般社団法人 など。英語は終わりの Inc.・Co., Ltd. など）と、頭の「The」を外す
 * - 学校の言い換え（高等学校と高校、中学校と中学 など）をそろえる
 * - 空白・中黒・ハイフン・記号などの区切りは外す（入れ方の違いで符号を変えない）
 * 略した名前（東大）や、英語とカタカナ（Google とグーグル）は、ならしても同じにならない（画面で案内する）
 */
export function normalizeOrganizationName(value: string): string {
  let text = fold(value)
    .replace(/[\u{FE00}-\u{FE0F}\u{E0100}-\u{E01EF}]/gu, "")
    .toLowerCase()
    .replace(/ß/g, "ss")
    .replace(/[ぁ-ゖ]/g, (c) => String.fromCharCode(c.charCodeAt(0) + 0x60))
    .replace(/ヵ/g, "カ")
    .replace(/ヶ/g, "ケ");
  for (const form of LEGAL_FORMS) text = text.split(form).join(" ");
  // 日本語の法人の種類を外してから、英語の頭と終わりを見る（「Sakini Inc. 株式会社」も「sakini」に）
  text = text
    .trim()
    .replace(/^the\s+/u, "")
    .replace(TRAILING_LATIN_LEGAL_FORMS, "");
  for (const [from, to] of SCHOOL_SYNONYMS) text = text.split(from).join(to);

  const chars: string[] = [];
  for (const char of text) {
    if (!NAME_CHAR.test(char)) continue;
    if (char === "々") {
      const previous = chars.at(-1);
      if (previous) chars.push(previous);
      continue;
    }
    chars.push(KANJI_VARIANTS.get(char) ?? char);
  }
  return chars.join("");
}

/**
 * 名前だけでは、どこのことか分からない言葉（ならしたあとの形で比べる）。これだけで登録すると、
 * 同じ言葉を入れた関係のない人とまで、お相手にならなくなるので、受け付けない
 */
const GENERIC_NAMES = new Set(
  [
    "会社",
    "企業",
    "職場",
    "勤務先",
    "本社",
    "支社",
    "支店",
    "工場",
    "事務所",
    "大学",
    "大学院",
    "高校",
    "中学",
    "小学",
    "学校",
    "専門学校",
    "短大",
    "高専",
    "幼稚園",
    "保育園",
    "病院",
    "役所",
    "市役所",
    "区役所",
    "県庁",
    "銀行",
    "学生",
    "会社員",
    "公務員",
    "自営業",
    "自営",
    "フリーランス",
    "個人事業主",
    "主婦",
    "主夫",
    "無職",
    "パート",
    "アルバイト",
    "バイト",
    "派遣",
    "なし",
    "ない",
    "無し",
    "未定",
    "秘密",
    "ひみつ",
    "不明",
    "none",
    "na",
    "n/a",
    "test",
    "テスト",
  ].map(normalizeOrganizationName),
);

/** ならすと短すぎる名前か（記号だけ・1文字だけなど） */
export function acquaintanceNameTooShort(value: string): boolean {
  return Array.from(normalizeOrganizationName(value)).length < ACQUAINTANCE_NAME_MIN_LENGTH;
}

/** 「会社」「大学」など、それだけではどこのことか分からない名前か */
export function acquaintanceNameIsGeneric(value: string): boolean {
  return GENERIC_NAMES.has(normalizeOrganizationName(value));
}

/** 種類の呼び方（フォームの選択肢と、一覧の行） */
export const ACQUAINTANCE_KIND_LABELS: Record<AcquaintanceKind, string> = {
  workplace: "会社・団体",
  school: "学校",
};

/** 設定の「知り合いを避ける」の文言（Web の /settings/acquaintances とアプリの画面で共通） */
export const ACQUAINTANCE_TEXT = {
  title: "知り合いを避ける",
  /** 設定の画面からのリンク（節の見出しは title） */
  settingsLink: "会社や学校の名前を登録する",
  /** 設定の画面からのリンクの説明 */
  settingsDescription:
    "勤務先や学校の名前を登録すると、同じ名前を登録した人とはお相手になりません。",
  lead: [
    `会社・団体（勤務先や取引先など）と学校の名前を、あわせて${ACQUAINTANCE_MAX}つまで登録できます。同じ名前を登録した人とは、毎晩のAIマッチングでも、さがすでも、お相手になりません（お互いのさがすにも出ません）。`,
    "相手も同じ名前を登録しているときだけ効きます。同じ名前を登録した人がいるかどうかや、その人数はお知らせしません。",
    "登録した名前は、ほかの人には見えません。名前は元に戻せない形に変えて保存するため、あなたにも表示されません（種類と登録した日だけが出ます）。直すときは、消して登録し直してください。",
    "効くのは、登録した次の夜（1時ごろ）からです。すでに始まっているAIの会話・提案・本マッチングは、そのまま続きます。気になるお相手は、ブロックしてください。",
  ],
  /** 入れ方の案内（フォームの下） */
  hint: "正式な名前で入れてください（「株式会社」などは、付けても付けなくても同じ名前として扱います）。略した名前（「〇〇大」など）や英語の名前は別の名前として扱うので、よく使う呼び方も登録しておくと確実です。",
  formTitle: "名前を登録する",
  kindLegend: "種類",
  nameLabel: "名前",
  namePlaceholder: {
    workplace: "例：〇〇株式会社",
    school: "例：〇〇大学、〇〇高等学校",
  } satisfies Record<AcquaintanceKind, string>,
  add: "登録する",
  adding: "登録しています…",
  added: "登録しました。次の夜から、同じ名前を登録した人とはお相手になりません。",
  listTitle: "登録した名前",
  empty: "まだ登録していません。",
  registeredAt: (date: string) => `${date}に登録`,
  remaining: (count: number) => `あと${count}つ登録できます。`,
  full: `${ACQUAINTANCE_MAX}つ登録しています。ほかの名前を登録するときは、どれかを消してください。`,
  remove: "消す",
  removeConfirm:
    "この登録を消しますか？次の夜から、同じ名前を登録した人とも、お相手になることがあります。",
  removed: "登録を消しました。",
  cancel: "やめる",
  loadFailed: "読み込めませんでした。もう一度お試しください。",
  actionFailed: "できませんでした。もう一度お試しください。",
  errors: {
    empty: "名前を入れてください",
    tooLong: `名前は${ACQUAINTANCE_NAME_MAX_LENGTH}文字までで入れてください`,
    kind: "種類を選んでください",
    tooShort: "名前が短すぎます。正式な名前で入れてください",
    generic:
      "どこの会社や学校かが分かる名前で入れてください（「会社」「大学」などだけでは登録できません）",
    duplicate:
      "同じ名前は、もう登録しています（「株式会社」などの違いは、同じ名前として扱います）。",
    limit: `登録できるのは${ACQUAINTANCE_MAX}つまでです。ほかの名前を登録するときは、どれかを消してください。`,
    unavailable: "今は登録できません。時間をおいてお試しください。",
  },
} as const;
