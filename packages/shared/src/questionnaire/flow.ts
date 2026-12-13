import { QUESTIONNAIRE, type ChoiceOption, type Question } from "./definition";
import { isEmptyAnswer, type AnswerValue, type Answers } from "./validate";

/**
 * 初めて答えるときの質問票を、1問ずつ進める（Web とアプリで共通。設計判断 136）。
 * 選ぶ設問はタップで次へ進み、答えるたびに「あなたのAI」がひとこと返して、理解度が上がる。
 * ひとことは、仕組みのとおりのことだけを言う（回答は、あなたのAIの人物像と、お相手を探す条件に使われる）。
 */

/** 1問ずつ並べた設問（段の順・段の中の順） */
export type FlowQuestion = {
  /** 段の番号（QUESTIONNAIRE の添字） */
  stepIndex: number;
  /** 段の中での番号 */
  questionIndex: number;
  /** 全体での番号（1から） */
  number: number;
  question: Question;
};

export const QUESTION_FLOW: readonly FlowQuestion[] = QUESTIONNAIRE.flatMap((step, stepIndex) =>
  step.questions.map((question, questionIndex) => ({ stepIndex, questionIndex, question })),
).map((q, i) => ({ ...q, number: i + 1 }));

/** 全体での位置（見つからなければ -1） */
export function flowIndexOf(stepIndex: number, questionIndex: number): number {
  return QUESTION_FLOW.findIndex(
    (q) => q.stepIndex === stepIndex && q.questionIndex === questionIndex,
  );
}

/** 「12 / 32・あと20問」の数 */
export function flowProgress(flowIndex: number): { number: number; total: number; left: number } {
  const total = QUESTION_FLOW.length;
  const number = Math.min(Math.max(flowIndex + 1, 1), total);
  return { number, total, left: total - number };
}

/** 進み具合の横に出す残り（最後の1問は、励ましを込めて「最後の質問です！」。設計判断 161） */
export function flowRemainingText(flowIndex: number): string {
  const { left } = flowProgress(flowIndex);
  return left > 0 ? `あと${left}問` : "最後の質問です！";
}

/**
 * 段を答え終えたときの、あなたのAIの励まし（基本情報・希望条件・価値観の終わりの3回。オーナーの判断
 * 2026-12-03。設計判断 161）。途中でやめないように、区切りで労い、残りを伝える。
 * flowIndex は、答えた設問の位置。段の終わりでなければ null。最後の段の終わりは、写真の画面のお礼
 * （questionnaireThanks）に任せる
 */
export function stepCheer(flowIndex: number): string | null {
  const current = QUESTION_FLOW[flowIndex];
  const following = QUESTION_FLOW[flowIndex + 1];
  if (!current || !following || following.stepIndex === current.stepIndex) return null;
  switch (QUESTIONNAIRE[current.stepIndex]?.id) {
    case "basic":
      return "基本情報はここまでです。ありがとうございます！次は、お相手への希望です。";
    case "preferences":
      // 半分を過ぎていることは、テストで確かめる（設問を足し引きしたときに、うそにならないように）
      return "半分を過ぎました！次は、あなたの価値観です。";
    case "values":
      return `残りは話し方の${QUESTION_FLOW.length - (flowIndex + 1)}問です。もうちょっとです！`;
    default:
      return null;
  }
}

/** あなたのAIのひとこと（cheer は段の終わりの励まし。画面では目立つように太く出す。設計判断 161） */
export type FlowReaction = { text: string; cheer: boolean };

/** 答えた設問（flowIndex の位置）への、あなたのAIのひとこと。段の終わりなら、答えへの返事より励ましを優先する */
export function flowReaction(
  flowIndex: number,
  value: AnswerValue | undefined,
): FlowReaction | null {
  const current = QUESTION_FLOW[flowIndex];
  if (!current) return null;
  const cheer = stepCheer(flowIndex);
  if (cheer) return { text: cheer, cheer: true };
  const text = aiReaction(current.question, value);
  return text ? { text, cheer: false } : null;
}

/**
 * 質問票を答え終えたときのお礼（写真の画面の上に、あなたのAIの玉と出す。オーナーの判断 2026-12-03。
 * 設計判断 161）。理解度と、残りの手続き（写真→あなたのAIを作る）への励ましを添える
 */
export function questionnaireThanks(understanding: number): { title: string; lines: string[] } {
  return {
    title: `${QUESTION_FLOW.length}問、おつかれさまでした！`,
    lines: [
      "答えてくれて、ありがとうございました。",
      `あなたのAIの理解度は${understanding}%です。`,
      "あと少しで、あなたのAIができあがります。",
    ],
  };
}

/**
 * 続きから始める位置：必須で、まだ答えていない最初の設問（全部答えていれば最後の設問）。
 * 1問ごとに保存するので、閉じても答えたところの次から再開できる
 */
export function resumeFlowIndex(answers: Answers): number {
  const index = QUESTION_FLOW.findIndex(
    (q) => q.question.required && isEmptyAnswer(answers[q.question.id]),
  );
  return index === -1 ? QUESTION_FLOW.length - 1 : index;
}

/** 選んだら次へ進む設問（1つ選ぶ設問と、はい・いいえ） */
export function advancesOnSelect(question: Question): boolean {
  return question.type === "single" || question.type === "boolean";
}

/**
 * あなたのAIの理解度（0〜100）。必須は1、任意は0.5の重み。
 * 自己紹介は、目安の100文字で満点（必須の30文字で半分）。答えるほど上がる
 */
export function aiUnderstanding(answers: Answers): number {
  let total = 0;
  let got = 0;
  for (const { question } of QUESTION_FLOW) {
    const weight = question.required ? 1 : 0.5;
    total += weight;
    const value = answers[question.id];
    if (isEmptyAnswer(value)) continue;
    if (question.id === "self_intro" && typeof value === "string") {
      const length = value.trim().length;
      got += weight * (length >= 100 ? 1 : length >= 30 ? 0.5 + (0.5 * (length - 30)) / 70 : 0.25);
      continue;
    }
    got += weight;
  }
  return Math.round((got / total) * 100);
}

function labelOf(options: readonly ChoiceOption[], value: unknown): string | null {
  return options.find((o) => o.value === value)?.label ?? null;
}

/** 会話の話し方の設問（あなたのAIの話し方に使う。答え方は厳密さとノリの段階。設計判断 226） */
const STYLE_QUESTIONS = new Set(["tone", "message_length", "emoji", "humor", "strictness"]);

/**
 * 答えたときの、あなたのAIのひとこと（答えの中身はこの端末の中で組み立てるだけで、どこへも送らない）。
 * ニックネームと性別は、あいさつだけにする
 */
export function aiReaction(question: Question, value: AnswerValue | undefined): string | null {
  if (value === undefined || isEmptyAnswer(value)) return null;
  if (question.id === "display_name" && typeof value === "string") {
    return `${value.trim()}さん、よろしくお願いします。あなたの代わりに話すAIです。`;
  }
  if (question.id === "gender" || question.id === "seeking_gender") {
    return "ありがとうございます。お相手を探すときに使います。";
  }
  if (question.id === "self_intro") {
    return "あなたらしさが伝わってきました。この文章をもとに話します。";
  }
  switch (question.type) {
    case "single": {
      const label = labelOf(question.options, value);
      if (!label) return null;
      if (STYLE_QUESTIONS.has(question.id)) return `「${label}」で話すようにします。`;
      if (question.hardConstraint) return `「${label}」ですね。お相手を探すときに使います。`;
      return `「${label}」ですね。覚えておきます。`;
    }
    case "multi": {
      if (!Array.isArray(value)) return null;
      const labels = value.map((v) => labelOf(question.options, v)).filter(Boolean);
      if (labels.length === 0) return null;
      const head = labels.slice(0, 2).join("、");
      const more = labels.length > 2 ? `など${labels.length}つ` : "";
      return `${head}${more}ですね。話のきっかけにします。`;
    }
    case "range": {
      if (typeof value !== "object" || Array.isArray(value)) return null;
      return `${value.min}〜${value.max}${question.unit}の方を探します。`;
    }
    case "prefectures": {
      if (!Array.isArray(value)) return null;
      // 居住地は候補から外す条件にしない。近い人を優先するだけ（設計判断 146）
      return `${value.length}つの都道府県の人を優先して紹介します。`;
    }
    case "boolean":
      return question.hardConstraint ? "お相手を探すときに使います。" : "覚えておきます。";
    case "text":
      return "ありがとうございます。話すときの参考にします。";
  }
}

const OCCUPATION_SENTENCES: Record<string, string> = {
  employee: "会社員として働いています。",
  public_servant: "公務員として働いています。",
  executive: "会社を経営しています。",
  self_employed: "自営業・フリーランスで働いています。",
  professional: "専門職として働いています。",
  student: "学生です。",
};

const HOLIDAY_SENTENCES: Record<string, string> = {
  weekends: "お休みは土日です。",
  weekdays: "お休みは平日です。",
  irregular: "お休みは不定期です。",
};

const DRINKING_SENTENCES: Record<string, string> = {
  never: "お酒は飲みません。",
  sometimes: "お酒はときどき飲みます。",
  often: "お酒はよく飲みます。",
};

/**
 * 自己紹介の下書き（それまでの答えから組み立てる。AI は使わないので費用はかからない）。
 * そのまま使うと「あなたらしさ」は伝わりにくいので、画面では、好きなことの具体的な話を足すよう勧める。
 * 材料がなければ null
 */
export function selfIntroDraft(answers: Answers): string | null {
  const parts: string[] = [];
  const occupation = OCCUPATION_SENTENCES[String(answers.occupation ?? "")];
  if (occupation) parts.push(occupation);
  const holiday = HOLIDAY_SENTENCES[String(answers.holidays ?? "")];
  if (holiday) parts.push(holiday);
  const interests = QUESTIONNAIRE[0]?.questions.find((q) => q.id === "interests");
  if (interests?.type === "multi" && Array.isArray(answers.interests)) {
    const labels = answers.interests
      .map((v) => labelOf(interests.options, v))
      .filter(Boolean)
      .slice(0, 3);
    if (labels.length > 0) parts.push(`${labels.join("、")}が好きです。`);
  }
  const drinking = DRINKING_SENTENCES[String(answers.drinking ?? "")];
  if (drinking) parts.push(drinking);
  if (parts.length === 0) return null;
  parts.push("よろしくお願いします。");
  return parts.join("");
}

/** 自己紹介の下書きの横に出す、足してほしいことの案内 */
export const SELF_INTRO_DRAFT_HINT =
  "下書きに、好きなことの具体的な話（最近行った場所、はまっていることなど）を足すと、あなたらしさが伝わります。100文字以上がおすすめです。";

/**
 * 背景のシャボン玉に入れる写真（架空の人物。オーナーの判断。設計判断 136・173・223）。
 * AI の画像生成で作った画像から、顔のまわりを正方形に切り出し、ぼかした版だけ置く（240×240、ぼかしは
 * 人だと分かる弱さの半径3。JPEG の品質72、位置情報などのメタデータなし。設計判断 173）。
 * お相手に希望する性別で選び、その他・未回答なら出さない。
 * 服装・髪型・場所を変えた男女8枚ずつ。女性8枚と male-1 は Canva の AI 画像生成、male-2〜8 は
 * Gemini API の画像生成（Nano Banana 2.1）で作った（設計判断 223）。
 * 足すときは、Web の public/backdrops とアプリの assets/backdrops に同じ画像を置き、アプリの lib/backdrops.ts にも足す
 * （Web のテストで、両方が同じ画像か・240×240 か・メタデータがないか・外した画像が残っていないかを確かめる）
 */
export const BACKDROPS = {
  female: [
    "female-1",
    "female-2",
    "female-3",
    "female-4",
    "female-5",
    "female-6",
    "female-7",
    "female-8",
  ],
  male: ["male-1", "male-2", "male-3", "male-4", "male-5", "male-6", "male-7", "male-8"],
} as const;

export type BackdropKind = keyof typeof BACKDROPS;

/**
 * 一度に浮かべる、写真のシャボン玉の数（オーナーの判断 2026-12-03。設計判断 173）。
 * 写真が足りなければ、足りない分は画面で写真のない玉にする
 */
export const BACKDROP_BUBBLES = 4;

/**
 * シャボン玉を置く場所（Web とアプリで同じ。画面の端に寄せる。設計判断 173）。
 * size は幅390の画面での直径（px。狭い画面では幅に合わせて小さくし、広い画面でも大きくしない）。
 * top は高さに対する %、left・right は幅に対する %（負なら画面の外へはみ出す）。
 * photo は入れる写真の順（backdropNames の何番目か。写真が足りなければ、写真のない玉にする。小さい玉はいつも写真なし）。
 * float は上下に1往復する秒数、delay は動き出しの遅れ（秒）。玉ごとに変えて、そろって動かないようにする
 */
export type BackdropBubbleSpot = {
  size: number;
  top: number;
  left?: number;
  right?: number;
  photo?: number;
  float: number;
  delay: number;
};

export const BACKDROP_BUBBLE_SPOTS: readonly BackdropBubbleSpot[] = [
  { photo: 0, size: 104, top: 13, right: -4, float: 7.2, delay: 0 },
  { photo: 1, size: 92, top: 77, left: 9, float: 8.4, delay: 1.2 },
  { photo: 2, size: 80, top: 35, left: -7, float: 6.6, delay: 0.6 },
  { photo: 3, size: 68, top: 72, right: 16, float: 9, delay: 1.8 },
  { size: 26, top: 28, right: 8, float: 5.4, delay: 0.3 },
  { size: 18, top: 70, left: 38, float: 7.8, delay: 1.5 },
  { size: 22, top: 90, right: 7, float: 6.2, delay: 0.9 },
  { size: 14, top: 24, left: 10, float: 8.8, delay: 2.1 },
];

/** 背景の写真の組を替える間隔（何問ごとか。オーナーの判断 2026-11-28。32問で8組を見せる） */
export const BACKDROP_EVERY = 4;

/** 背景の写真の表示（実在の人物・利用者ではないことを、見える大きさで書く） */
export const BACKDROP_NOTE =
  "背景の写真は、AIで作ったイメージです（実在の人物・利用者ではありません）。";

/**
 * 背景のシャボン玉に入れる写真の名前（1問ずつ並べた順の位置 flowIndex で、4問ごとに次の組に替える。
 * 一周したら最初に戻る）。出さないときは空
 */
export function backdropNames(answers: Answers, flowIndex: number): string[] {
  const seeking = answers.seeking_gender;
  if (seeking !== "female" && seeking !== "male") return [];
  const names: readonly string[] = BACKDROPS[seeking];
  const count = Math.min(BACKDROP_BUBBLES, names.length);
  const slot = Math.floor(Math.max(0, flowIndex) / BACKDROP_EVERY);
  const start = (slot * count) % names.length;
  return [...names.slice(start), ...names.slice(0, start)].slice(0, count);
}

/** 条件に合う人数を出す下限（少ないときは出さない。細かい条件で人を絞り込めないように） */
export const MATCHING_COUNT_MIN = 10;

/** 「あなたの条件に合う人が、いま○人登録しています。」（下限より少なければ null） */
export function matchingCountText(count: number | null | undefined): string | null {
  if (typeof count !== "number" || count < MATCHING_COUNT_MIN) return null;
  return `あなたの条件に合う人が、いま${count.toLocaleString("ja-JP")}人登録しています。`;
}

/** 条件に合う人を数えるための条件（保存した回答から作る。そろっていなければ null） */
export type MatchingCountFilter = {
  /** お相手の性別（自分が希望する性別） */
  gender: "female" | "male";
  /** お相手が希望する性別（自分の性別） */
  seekingGender: string;
  /** 生年月日の範囲（両端を含む。YYYY-MM-DD） */
  bornFrom: string;
  bornTo: string;
};

function shiftYears(isoDate: string, years: number): Date {
  const [y, m, d] = isoDate.split("-").map(Number);
  return new Date(Date.UTC((y ?? 0) - years, (m ?? 1) - 1, d ?? 1));
}

function isoOf(date: Date): string {
  return date.toISOString().slice(0, 10);
}

/**
 * 希望する年齢の範囲を、生年月日の範囲にする（today は日本時間の日付）。
 * min 歳以上：today から min 年前の日までに生まれた人。max 歳以下：today から (max+1) 年前の翌日以降に生まれた人
 */
export function birthDateRangeForAges(
  min: number,
  max: number,
  today: string,
): { bornFrom: string; bornTo: string } {
  const bornTo = shiftYears(today, min);
  const bornFrom = shiftYears(today, max + 1);
  bornFrom.setUTCDate(bornFrom.getUTCDate() + 1);
  return { bornFrom: isoOf(bornFrom), bornTo: isoOf(bornTo) };
}

/**
 * 保存した回答から、条件に合う人を数える条件を作る（性別・希望する性別・年齢がそろったとき）。
 * 居住地では絞らない（候補から外す条件にしない。設計判断 146）
 */
export function matchingCountFilter(answers: Answers, today: string): MatchingCountFilter | null {
  const seeking = answers.seeking_gender;
  const gender = answers.gender;
  const range = answers.partner_age_range;
  if (seeking !== "female" && seeking !== "male") return null;
  if (typeof gender !== "string" || gender === "") return null;
  if (typeof range !== "object" || range === null || Array.isArray(range)) return null;
  return {
    gender: seeking,
    seekingGender: gender,
    ...birthDateRangeForAges(range.min, range.max, today),
  };
}
