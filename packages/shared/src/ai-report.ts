import type { Database } from "./database.types";

/**
 * AI が作った内容の報告（設計判断 74。Web と Expo で共通）。
 * Google Play の AI 生成コンテンツのポリシー：アプリから出ずに、不快な内容を報告・フラグできること。
 * 値は supabase/migrations/20261124130000_ai_content_reports.sql の enum と合わせる。
 */
export type AiReportSource = Database["public"]["Enums"]["ai_report_source"];
export type AiReportCategory = Database["public"]["Enums"]["ai_report_category"];

/** 報告の理由（画面の選択肢） */
export const AI_REPORT_CATEGORIES: readonly { value: AiReportCategory; label: string }[] = [
  { value: "offensive", label: "不快・攻撃的な内容" },
  { value: "sexual", label: "性的な内容" },
  { value: "discriminatory", label: "差別的な内容" },
  { value: "personal_info", label: "個人情報や連絡先" },
  { value: "not_me", label: "本人らしくない・事実と違う" },
  { value: "other", label: "その他" },
];

export const AI_REPORT_CATEGORY_VALUES = AI_REPORT_CATEGORIES.map((c) => c.value) as [
  AiReportCategory,
  ...AiReportCategory[],
];

/** 報告した内容の種類（運営の画面） */
export const AI_REPORT_SOURCE_LABELS: Record<AiReportSource, string> = {
  conversation: "AIどうしの会話",
  profile: "お相手の自己紹介",
  preview: "あなたのAIのサンプル会話",
  persona: "あなたのAIの設定",
  ai_chat: "AIとの会話（人の質問への AI の返事）",
};

/** 報告とともに残す内容の上限（文字数） */
export const AI_REPORT_EXCERPT_MAX = 4000;

type Turn = { turn: number; speaker: "a" | "b"; content: string };

/** 報告とともに残す内容を上限までにする（自己紹介などが長いときに、報告が受け付けられなくならないよう） */
export function truncateAiReportExcerpt(text: string): string {
  return text.length > AI_REPORT_EXCERPT_MAX ? text.slice(0, AI_REPORT_EXCERPT_MAX) : text;
}

/**
 * 会話を、報告とともに残す文字にする（「1. [A] …」の形。上限を超える分は切る）。
 * A・B は会話の側（運営は管理画面の会話のページで、どちらが誰かを確かめる）
 */
export function conversationExcerpt(turns: readonly Turn[]): string {
  return truncateAiReportExcerpt(
    turns.map((t) => `${t.turn + 1}. [${t.speaker === "a" ? "A" : "B"}] ${t.content}`).join("\n"),
  );
}

/**
 * AIとの会話（設計判断 190）の1往復を、報告とともに残す文字にする（人の質問と、AI の返事）。
 * サーバーが、報告した人が読める会話（RLS）から写す
 */
export function aiChatReportExcerpt(turn: { question: string; answer: string }): string {
  return truncateAiReportExcerpt(`質問：${turn.question}\nAIの返事：${turn.answer}`);
}

/**
 * サンプル会話を、報告とともに残す文字にする（あなたのAI・テスト相手の AI の区別をつける）。
 * サンプル会話は保存しないので、画面に出ていた判定の理由も残す
 */
export function previewExcerpt(
  messages: readonly { speaker: "a" | "b"; content: string }[],
  reasons: readonly string[] = [],
): string {
  return truncateAiReportExcerpt(
    [
      ...messages.map(
        (m) => `${m.speaker === "a" ? "あなたのAI" : "テスト相手のAI"}：${m.content}`,
      ),
      ...reasons.map((r) => `判定の理由：${r}`),
    ].join("\n"),
  );
}
