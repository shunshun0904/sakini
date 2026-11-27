/**
 * ホームの「AIが話したお相手」（設計書の画面一覧。設計判断 126。Web・アプリで同じ文言）。
 * 数は DB の my_conversation_count が返す。話し終えた会話だけを数え、同じ2人は一度しか話さないので人数と同じ。
 * さがすで選ばれて話した会話は、選ばれた側には AIマッチングになるまで数えない（選ばれたことを知らせない。設計判断 122）
 */
export const CONVERSATION_COUNT_TEXT = {
  label: "AIが話したお相手",
  note: "これまでにあなたのAIが話した人数",
  value: (count: number) => `${count}人`,
} as const;
