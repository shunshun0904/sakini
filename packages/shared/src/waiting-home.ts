import { avatarHash } from "./agent-avatar";
import { DAILY_QUESTIONS } from "./questionnaire/daily";
import {
  ALL_QUESTIONS,
  findQuestion,
  optionLabel,
  type Question,
} from "./questionnaire/definition";
import { isEmptyAnswer } from "./questionnaire/validate";

/**
 * お相手を待つ日のホーム（Web・アプリで共通。オーナーの判断 2026-12-22。設計判断 241）。
 *   日替わりの1問：まだ答えていない任意の質問と軽い質問から、1日1問だけ出す
 *   あなたのAIのひとこと：用意した文から、本人の回答や話した数に合うものを日替わりで選ぶ（Claude は呼ばない）
 * どちらも日付（日本時間）と本人の id から決めるので、同じ日は何度開いても同じ
 */

const DAY_MS = 24 * 60 * 60 * 1000;

/** 日本時間の日付を、1日ごとに1つ増える番号にする */
function jstDay(time: number): number {
  return Math.floor((time + 9 * 60 * 60 * 1000) / DAY_MS);
}

/** 日替わりで出す質問（質問票の任意の質問と、軽い質問） */
export const DAILY_POOL: readonly Question[] = [
  ...ALL_QUESTIONS.filter((q) => !q.required),
  ...DAILY_QUESTIONS,
];

/** 本人の回答の1行（questionnaire_answers） */
export type AnswerRow = { question_id: string; answer: unknown; updated_at: string };

export type DailyQuestionState =
  | { kind: "ask"; question: Question }
  /** 今日はもう答えた（次は明日） */
  | { kind: "answered" }
  /** すべて答えた */
  | { kind: "finished" };

/** 今日の1問。まだ答えていないものから日替わりで選ぶ（答えないまま日が変わると、別の質問になる） */
export function dailyQuestion(
  rows: readonly AnswerRow[],
  seed: string,
  now: Date = new Date(),
): DailyQuestionState {
  const today = jstDay(now.getTime());
  const answered = new Map(
    rows.filter((r) => !isEmptyAnswer(r.answer)).map((r) => [r.question_id, r.updated_at]),
  );
  const open = DAILY_POOL.filter((q) => !answered.has(q.id));
  if (open.length === 0) return { kind: "finished" };
  const answeredToday = DAILY_POOL.some((q) => {
    const at = answered.get(q.id);
    return at !== undefined && jstDay(new Date(at).getTime()) === today;
  });
  if (answeredToday) return { kind: "answered" };
  const question = open[(today + avatarHash(seed)) % open.length];
  return question ? { kind: "ask", question } : { kind: "finished" };
}

export const DAILY_QUESTION_TEXT = {
  title: "今日の1問",
  /** 質問の下。答えの使い道と、だれに見えるかを先に伝える */
  note: "答えは今夜、あなたのAIに反映します。",
  visibleNote: "お相手に見えるあなたの紹介文にも入ります。",
  submit: "答える",
  empty: "答えを選ぶか、書いてください。",
  answered: "答えを受け取りました。今夜、あなたのAIに反映します。",
  tomorrow: "明日、また1問お届けします。",
  toAnswers: "これまでの答えを見る",
  failed: "保存できませんでした。時間をおいて、もう一度お試しください。",
  /** あなたのAIの画面に出す、これまでの答えの一覧 */
  listTitle: "今日の1問の答え",
  listNote:
    "お相手に見えるあなたの紹介文に入ります。消すと、次にAIを作り直すとき（毎晩）に紹介文からも消えます。",
  remove: "消す",
} as const;

/** 質問の下に出す説明。軽い質問の答えは紹介文に入るので、お相手にも見えることを添える */
export function dailyQuestionNote(question: Question): string {
  return isDailyQuestion(question.id)
    ? `${DAILY_QUESTION_TEXT.note}${DAILY_QUESTION_TEXT.visibleNote}`
    : DAILY_QUESTION_TEXT.note;
}

const DAILY_IDS = new Set(DAILY_QUESTIONS.map((q) => q.id));

export function isDailyQuestion(id: string): boolean {
  return DAILY_IDS.has(id);
}

export type DailyAnswer = { id: string; label: string; answer: string };

/** 軽い質問のこれまでの答え（定義の順。あなたのAIの画面で見て、消せる） */
export function dailyAnswers(rows: readonly Omit<AnswerRow, "updated_at">[]): DailyAnswer[] {
  const values = new Map(rows.map((r) => [r.question_id, r.answer]));
  return DAILY_QUESTIONS.flatMap((q) => {
    const option = q.options.find((o) => o.value === values.get(q.id));
    return option ? [{ id: q.id, label: q.label, answer: option.label }] : [];
  });
}

export type AgentWordInput = {
  seed: string;
  /** あなたのAIの話し方（口調と絵文字に使う） */
  style: Readonly<Record<string, unknown>> | null | undefined;
  rows: readonly AnswerRow[];
  prelaunch: boolean;
  /** 今夜、新しいお相手を選んで話し始めるか（お休み中・自動を止めている・事前登録の間は false） */
  matchingTonight: boolean;
  /** これまでに話したお相手の人数（読めなければ null） */
  conversations: number | null;
  now?: Date;
};

/** 日替わりで選ぶ文（[ていねいな口調, くだけた口調]）。していないことを、したように書かない */
function wordCandidates(input: AgentWordInput): (readonly [string, string])[] {
  const answers = new Map(input.rows.map((r) => [r.question_id, r.answer]));
  const labels = (id: string): string[] => {
    const question = findQuestion(id);
    const value = answers.get(id);
    if (question?.type !== "multi" || !Array.isArray(value)) return [];
    const known = new Set(question.options.map((o) => o.value));
    return value
      .filter((v): v is string => typeof v === "string" && known.has(v))
      .map((v) => optionLabel(question, v));
  };
  const words: (readonly [string, string])[] = [
    [
      "あなたのことを教えてもらうほど、あなたらしく話せるようになります。",
      "あなたのことを教えてくれるほど、あなたらしく話せるようになるよ。",
    ],
    [
      "話したくない話題があれば、質問票で教えてくださいね。",
      "話したくない話題があったら、質問票で教えてね。",
    ],
    [
      "お相手を待つ間に、あなたのことを教えてもらえるとうれしいです。",
      "お相手を待つ間に、あなたのことを教えてくれるとうれしいな。",
    ],
  ];
  for (const label of labels("interests")) {
    words.push([
      `「${label}」の話、お相手としてみたいです。`,
      `「${label}」の話、お相手としてみたいな。`,
    ]);
  }
  for (const label of labels("life_priorities")) {
    words.push([
      `「${label}」を大切にしているところ、私も大切にして話しますね。`,
      `「${label}」を大切にしてるところ、私も大切にして話すね。`,
    ]);
  }
  for (const label of labels("favorite_topics")) {
    words.push([
      `「${label}」の話題は、会話で取り上げますね。`,
      `「${label}」の話題は、会話で取り上げるね。`,
    ]);
  }
  if (input.prelaunch) {
    words.push(
      [
        "β版が始まったら、お相手のAIとお話ししてきますね。",
        "β版が始まったら、お相手のAIと話してくるね！",
      ],
      [
        "β版が始まるまでに、あなたのことをもっと教えてください。",
        "β版が始まるまでに、あなたのことをもっと教えて！",
      ],
    );
  }
  if (input.matchingTonight) {
    words.push(["今夜も、お相手を探してきますね。", "今夜も、お相手を探してくるね！"]);
  }
  if (!input.prelaunch && input.conversations !== null && input.conversations > 0) {
    words.push([
      `これまでに${input.conversations}人のお相手とお話ししました。`,
      `これまでに${input.conversations}人のお相手と話したよ。`,
    ]);
  }
  return words;
}

/** あなたのAIのひとこと（待つ日のホームで、アバターの吹き出しに出す） */
export function agentWord(input: AgentWordInput): string {
  const words = wordCandidates(input);
  const day = jstDay((input.now ?? new Date()).getTime());
  const picked = words[(day + avatarHash(input.seed)) % words.length] ?? words[0];
  const text = picked?.[input.style?.tone === "casual" ? 1 : 0] ?? "";
  const emoji = input.style?.emoji;
  return emoji === "often" ? `${text}✨😊` : emoji === "sometimes" ? `${text}😊` : text;
}
