/**
 * プロフィールの充実度（Web・Expo で共通）。男女とも、写真とプロフィールの入力を勧めるために使う。
 * 会話相手の選び方には使わない（オーナーの判断）。そのため「なぜ効くのか」は、仕組みとして本当のことだけを書く。
 *   写真　　　　：運営の確認を通った写真が、AIマッチングしたお相手のプロフィールに出る
 *   自己紹介・こだわり：あなたのAIが話す材料になり、お相手に見せる紹介文（AIがまとめたもの）にも使われる
 *   趣味　　　　：会話相手を選ぶときの一致度の計算に使い、お相手のプロフィールにも出る
 *   話したい話題：あなたのAIが会話で選ぶ話題になる
 */

/** 充実度に使う質問票の設問（写真のほかに読む回答） */
export const COMPLETENESS_QUESTION_IDS = [
  "self_intro",
  "interests",
  "values_note",
  "favorite_topics",
] as const;

/** 写真の目安の枚数 */
export const RICH_PHOTO_COUNT = 3;
/** 自己紹介の目安の文字数（必須は30文字から） */
export const RICH_SELF_INTRO_LENGTH = 100;
/** 趣味の目安の数（必須は1つから） */
export const RICH_INTEREST_COUNT = 3;

export type CompletenessItemId =
  "photo_first" | "photo_three" | "self_intro" | "interests" | "values_note" | "favorite_topics";

/** 入力し直す場所（質問票の編集で開く写真の画面か、設問の id） */
export type CompletenessTarget =
  "photos" | "self_intro" | "interests" | "values_note" | "favorite_topics";

export type CompletenessItem = {
  id: CompletenessItemId;
  label: string;
  /** 入力すると何に使われるか（仕組みの説明） */
  why: string;
  done: boolean;
  /** 運営の確認待ちの写真があり、承認されると済みになる */
  reviewing: boolean;
  /** あとどれだけか（例：「あと2枚」） */
  remaining: string | null;
  target: CompletenessTarget;
};

export type Completeness = {
  items: CompletenessItem[];
  done: number;
  total: number;
  /** 0〜100 */
  percent: number;
  /** 次に勧める項目（すべて済みなら null）。確認待ちでない、上から最初の未完了 */
  next: CompletenessItem | null;
};

export type CompletenessInput = {
  /** 運営の確認を通った写真の数 */
  approvedPhotos: number;
  /** 運営の確認待ちの写真の数 */
  pendingPhotos: number;
  /** 質問票の回答（設問 id → 回答） */
  answers: Readonly<Record<string, unknown>>;
};

function textLength(value: unknown): number {
  return typeof value === "string" ? [...value.trim()].length : 0;
}

function listLength(value: unknown): number {
  return Array.isArray(value) ? value.length : 0;
}

/** プロフィールの充実度を出す（6項目。どれも同じ重さ） */
export function profileCompleteness({
  approvedPhotos,
  pendingPhotos,
  answers,
}: CompletenessInput): Completeness {
  const approved = Math.max(0, approvedPhotos);
  const pending = Math.max(0, pendingPhotos);
  const introLength = textLength(answers.self_intro);
  const interestCount = listLength(answers.interests);

  const items: CompletenessItem[] = [
    {
      id: "photo_first",
      label: "写真を1枚以上",
      why: "AIマッチングしたお相手は、あなたの写真とプロフィールを見て「いいね」を決めます。1枚目は、顔がわかる写真がおすすめです。",
      done: approved >= 1,
      reviewing: approved < 1 && approved + pending >= 1,
      remaining: null,
      target: "photos",
    },
    {
      id: "photo_three",
      label: `写真を${RICH_PHOTO_COUNT}枚以上`,
      why: "趣味や休日の様子がわかる写真は、お相手との会話のきっかけになります。",
      done: approved >= RICH_PHOTO_COUNT,
      reviewing: approved < RICH_PHOTO_COUNT && approved + pending >= RICH_PHOTO_COUNT,
      remaining:
        approved + pending < RICH_PHOTO_COUNT
          ? `あと${RICH_PHOTO_COUNT - approved - pending}枚`
          : null,
      target: "photos",
    },
    {
      id: "self_intro",
      label: `自己紹介を${RICH_SELF_INTRO_LENGTH}文字以上`,
      why: "自己紹介は、あなたのAIが話す材料になり、お相手に見せる紹介文（AIがまとめたもの）にも使われます。",
      done: introLength >= RICH_SELF_INTRO_LENGTH,
      reviewing: false,
      remaining:
        introLength < RICH_SELF_INTRO_LENGTH
          ? `あと${RICH_SELF_INTRO_LENGTH - introLength}文字`
          : null,
      target: "self_intro",
    },
    {
      id: "interests",
      label: `趣味を${RICH_INTEREST_COUNT}つ以上`,
      why: "趣味は、お相手のプロフィールに出て、共通の話題を見つける手がかりになります。毎晩の会話相手を選ぶときの一致度の計算にも使われます。",
      done: interestCount >= RICH_INTEREST_COUNT,
      reviewing: false,
      remaining:
        interestCount < RICH_INTEREST_COUNT ? `あと${RICH_INTEREST_COUNT - interestCount}つ` : null,
      target: "interests",
    },
    {
      id: "values_note",
      label: "大切にしている考え・こだわり",
      why: "あなたのAIが、あなたの価値観をふまえて話せるようになります。お相手に見せる紹介文にも使われます。",
      done: textLength(answers.values_note) > 0,
      reviewing: false,
      remaining: null,
      target: "values_note",
    },
    {
      id: "favorite_topics",
      label: "話したい話題",
      why: "あなたのAIが、選んだ話題をお相手との会話で取り上げます。",
      done: listLength(answers.favorite_topics) > 0,
      reviewing: false,
      remaining: null,
      target: "favorite_topics",
    },
  ];

  const done = items.filter((item) => item.done).length;
  return {
    items,
    done,
    total: items.length,
    percent: Math.round((done / items.length) * 100),
    next: items.find((item) => !item.done && !item.reviewing) ?? null,
  };
}

/** プロフィールの充実度の画面で、入力するとどうなるかをまとめて伝える文 */
export const COMPLETENESS_LEAD =
  "プロフィールは、あなたのAIが話す材料になり、AIマッチングしたお相手が「いいね」を決める手がかりにもなります。";
