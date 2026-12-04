import { NOTIFY_ONLY_CONVERSATION_FLAGS, type ConversationFlagCategory } from "@sakini/shared";

/**
 * 運営が確かめる内容（会話の不適切な内容・AIとの会話の確かめる質問）の並べる順。
 * 未対応を先に、その中で18歳未満の疑いを先に、知らせるだけの勧誘の前ぶれを後に（同じ順位の中は新しい順のまま）
 */
export function flagRank(flag: { status: string; category: ConversationFlagCategory }): number {
  const order =
    flag.category === "minor" ? 0 : NOTIFY_ONLY_CONVERSATION_FLAGS.has(flag.category) ? 2 : 1;
  return (flag.status === "open" ? 0 : 3) + order;
}

/** 日本時間の、その日の0時（ISO 文字列。1日の上限は日本時間の0時に戻る） */
export function jstDayStart(now: Date = new Date()): string {
  const day = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Tokyo" }).format(now); // YYYY-MM-DD
  return new Date(`${day}T00:00:00+09:00`).toISOString();
}
