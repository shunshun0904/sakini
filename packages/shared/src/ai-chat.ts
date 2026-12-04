/**
 * AIとの会話（設計判断 190。Web とアプリで共通の決まりと文言）。
 * AIマッチングの提案を受けた人（話す人）が、返事をする前に、お相手（持ち主）の AI に質問できる。
 * AI は、持ち主の人物像とプロフィール、AIどうしの会話だけをもとに答える（ワーカーの engine/chat.py）。
 * - 話せるのは、自分宛ての提案が返事待ちで期限内のお相手の AI だけ。年齢確認が済んだ人どうしだけ
 * - 1人のお相手の AI と1日に話せる回数と、1日に話せる人数には上限がある（日本時間の0時に戻る。
 *   上限は運営が変えられるので、画面は API が返す数を出す）
 * - 会話は、お相手（持ち主）が読める（話す画面で先に伝える）。お相手には知らせない
 * - 連絡先や URL は送れない。運営が確かめる内容が見つかった質問は、運営に知らせ、お相手には見せない
 */

import type { AiChatUsage } from "./api/schemas";

/** 質問の長さの上限（DB の ai_chat_turns.question と同じ） */
export const AI_CHAT_QUESTION_MAX = 300;

/** 返事の長さの上限（DB の ai_chat_turns.answer と、ワーカーの ai_chat.ANSWER_MAX と同じ） */
export const AI_CHAT_ANSWER_MAX = 1000;

/**
 * 返事を待つ質問を「作っている」とみなす時間（ミリ秒）。これより前から返事のない質問は、止まったものとして
 * 画面に出さない（DB の begin_ai_chat_turn は、次の質問のときに消す。どちらも3分）
 */
export const AI_CHAT_PENDING_MS = 3 * 60 * 1000;

/** API の失敗の文言（Web の API が返し、画面とアプリはそのまま出す） */
export const AI_CHAT_ERROR_TEXT = {
  /** 運営が止めている・お相手が受け付けない設定にした・提案の期限が切れたなど（理由は分けて伝えない） */
  unavailable: "いまは、お相手のAIと話せません。",
  contactBlocked: "連絡先やURLは送れません。",
  replyFailed: "うまく返事を作れませんでした。言い方を変えて、もう一度お試しください。",
  busy: "前の質問への返事を作っています。少し待ってから送ってください。",
  turnsLimited: "今日、このお相手のAIと話せる回数は終わりました。明日また話せます。",
  peopleLimited: "今日、AIと話せる人数は終わりました。明日また話せます。",
  /** 全員の分を合わせた1日のトークンの上限（日本時間の0時に戻る） */
  tokenLimited: "今日はAIとの会話が混み合っています。明日またお試しください。",
  questionLength: `質問は${AI_CHAT_QUESTION_MAX}文字以内で入力してください。`,
  notStarted: "まだお相手のAIと話していません。",
} as const;

/**
 * このお相手の AI と、今日あと何回話せるか。今日まだ話していないお相手で、話せる人数が終わっていたら0
 */
export function aiChatTurnsLeft(usage: AiChatUsage): number {
  if (usage.turnsToday === 0 && usage.peopleToday >= usage.peoplePerDay) return 0;
  return Math.max(0, usage.turnsPerDay - usage.turnsToday);
}
