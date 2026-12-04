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

/** 今日はもう話せないときの文言（回数か人数の上限。まだ話せるなら null） */
export function aiChatLimitText(usage: AiChatUsage): string | null {
  if (aiChatTurnsLeft(usage) > 0) return null;
  return usage.turnsToday === 0 && usage.peopleToday >= usage.peoplePerDay
    ? AI_CHAT_ERROR_TEXT.peopleLimited
    : AI_CHAT_ERROR_TEXT.turnsLimited;
}

/** 画面の文言（Web とアプリで共通。name はお相手のニックネーム） */
export const AI_CHAT_TEXT = {
  /** 話す欄（自分宛ての提案の画面） */
  title: (name: string) => `${name}さんのAIと話す`,
  lead: (name: string) =>
    `いいね・見送るを決める前に、${name}さんのAIに質問できます。AIは、${name}さんの質問票の回答とプロフィールをもとに答えます。返事は${name}さん本人の言葉ではありません。`,
  /** 話す前に伝えること（会話は持ち主が読める） */
  notice: (name: string) => `この会話は、${name}さんも読めます。連絡先やURLは送れません。`,
  questionLabel: "AIへの質問",
  placeholder: "例：休みの日は、どんなふうに過ごしていますか？",
  send: "送る",
  /** 返事を待つ間 */
  replying: "返事を作っています…",
  you: "あなた",
  counterpartAi: (name: string) => `${name}さんのAI`,
  turnsLeft: (count: number) => `今日は、あと${count}回話せます。`,
  /** 話して楽しかったか（AIのモテに使う。お相手には知らせない） */
  enjoyed: "楽しかった",
  enjoyedHelp: "お相手には通知されません（いいねとは別です）。",
  /** 話したあと、本人へつなぐ */
  continueWithPerson: (name: string) =>
    `続きは${name}さん本人と。気になったら「いいね」を送りましょう。`,
  sendFailed: "送れませんでした。もう一度お試しください。",
  /** お相手が自分の AI と話した会話（持ち主が読む） */
  receivedTitle: (name: string) => `${name}さんが、あなたのAIと話しました`,
  receivedLead: (name: string) =>
    `${name}さんの質問に、あなたのAIが答えた会話です。あなたが読んだかどうかは、${name}さんに伝わりません。`,
  receivedReport: "気になる質問があったときは、下の「通報する」から運営に知らせてください。",
  myAi: "あなたのAI",
  counterpart: (name: string) => `${name}さん`,
  /** AI の返事の報告（AI が作った内容の報告。設計判断 74） */
  reportAnswer: "この返事を報告する",
  /** 設定 */
  settingTitle: "AIとの会話",
  settingLabel: "お相手があなたのAIと話せる",
  settingDescription:
    "AIマッチングしたお相手が、いいね・見送るを決める前に、あなたのAIに質問できます。あなたのAIは、質問票の回答とプロフィールをもとに答えます。会話は、そのお相手のプロフィールの画面で読めます。オフにすると、新しく話せなくなります。",
} as const;

/**
 * ホームの前向きな数（設計判断 193。Web とアプリで共通）：この1週間で、あなたのAIと話した人の数。
 * 1人以上のときだけ出す。数は DB の my_ai_chat_talker_count（days 日。持ち主が読める会話だけを数える）。
 * 運営が見る2つの軸（AIのモテと本人のモテ）は、本人には出さない（オーナーの判断。2026-12-04）
 */
export const AI_CHAT_TALKERS_TEXT = {
  days: 7,
  label: "あなたのAIと話した人",
  note: "この1週間で、あなたのAIと話した人",
  value: (count: number) => `${count}人`,
} as const;
