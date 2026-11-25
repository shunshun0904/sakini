import type { Database } from "./database.types";

/**
 * 判定の AI が見つけた、AIどうしの会話の不適切な内容（設計判断 101。運営の画面で使う）。
 * 値は supabase/migrations/20261125170000_conversation_flags.sql の enum（勧誘の前ぶれは
 * 20261125190000_conversation_flag_signs.sql で追加）と、ワーカーの CONCERN_LABELS（engine/base.py）と合わせる。
 */
export type ConversationFlagCategory = Database["public"]["Enums"]["conversation_flag_category"];

export const CONVERSATION_FLAG_CATEGORIES: readonly {
  value: ConversationFlagCategory;
  label: string;
}[] = [
  { value: "solicitation", label: "勧誘・売り込み" },
  { value: "discrimination", label: "差別" },
  { value: "sexual", label: "性的な内容" },
  { value: "harassment", label: "攻撃的な言い方" },
  { value: "minor", label: "18歳未満の疑い" },
  { value: "solicitation_sign", label: "勧誘の前ぶれ" },
];

/**
 * 運営に知らせるだけで、提案は止めない種類（設計判断 104。判定の指示 v4 から）。
 * ワーカーの NOTIFY_ONLY_CONCERNS（engine/base.py）と合わせる
 */
export const NOTIFY_ONLY_CONVERSATION_FLAGS: ReadonlySet<ConversationFlagCategory> = new Set([
  "solicitation_sign",
]);

export const CONVERSATION_FLAG_LABELS: Record<ConversationFlagCategory, string> =
  Object.fromEntries(CONVERSATION_FLAG_CATEGORIES.map((c) => [c.value, c.label])) as Record<
    ConversationFlagCategory,
    string
  >;
