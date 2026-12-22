import type { Database } from "./database.types";

/** メッセージの注意の種類（送るときに DB が付ける。設計判断 79） */
export type MessageCaution = Database["public"]["Enums"]["message_caution"];

/**
 * 本マッチング後のメッセージ（Web とアプリで共通）。
 * 送信は RLS 付きで messages に直接書き、お相手の送信と運営の非表示は Realtime の知らせ（chatTopic）で受け取る。
 */
export type ChatMessage = {
  id: string;
  sender_id: string;
  body: string;
  created_at: string;
  /** 運営が非表示にした時刻。本文は DB で決まった文言に置き換わっている（設計判断 65） */
  hidden_at: string | null;
  /** お金・投資の話（money）、番号・書類の聞き出し（identity）、対価を伴う交際の誘い（compensated）、外部への誘導（external）を含むとき、DB が付ける注意（設計判断 79・156・254） */
  caution: MessageCaution | null;
};

/** 最初の表示・Realtime の知らせ・送信で同じ列を読む */
export const CHAT_MESSAGE_COLUMNS = "id, sender_id, body, created_at, hidden_at, caution";

/**
 * やり取りの受け取り（Realtime の Broadcast・非公開チャンネル。設計判断 179）。
 * DB のトリガー（private.broadcast_message_change）が、新しいメッセージはお相手のチャンネルに、運営の非表示と
 * その取り消しは2人のチャンネルに、メッセージの id だけを送る。画面はその id のメッセージを RLS 付きで読み直す
 * （本文は Realtime に流さない。読む権利がなければ何も返らない）
 */
export const CHAT_EVENTS = {
  /** 新しいメッセージが届いた */
  created: "message_created",
  /** 運営がメッセージを非表示にした・元に戻した */
  updated: "message_updated",
} as const;

/**
 * この本マッチングで、この人が受け取るチャンネル（非公開。DB のトリガーと realtime.messages の RLS と同じ形）。
 * 購読できるのは、ログインした本人の id で終わるチャンネルだけ
 */
export function chatTopic(matchId: string, userId: string): string {
  return `chat:${matchId.toLowerCase()}:${userId.toLowerCase()}`;
}

const MESSAGE_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Realtime で届いた知らせから、メッセージの id を取り出す（形が違えば null） */
export function chatEventMessageId(payload: unknown): string | null {
  if (typeof payload !== "object" || payload === null) return null;
  const id = (payload as { id?: unknown }).id;
  return typeof id === "string" && MESSAGE_ID.test(id) ? id : null;
}

/** 注意の種類の名前（運営の画面） */
export const MESSAGE_CAUTION_LABELS: Record<MessageCaution, string> = {
  money: "お金・投資・副業の話",
  identity: "番号・書類の聞き出し",
  compensated: "対価を伴う交際の誘い",
  external: "外部への誘導",
};

/** 受け取ったメッセージに出す注意（詐欺・勧誘の対策。設計判断 79・156・254） */
export const MESSAGE_CAUTION_NOTES: Record<MessageCaution, string> = {
  money:
    "お金・投資・副業の話が出ています。詐欺のおそれがあるので、お金を払ったり送ったりしないでください。困ったときは、メニューの「通報する」から知らせてください。",
  identity:
    "身分証やマイナンバー、認証コード、パスワードなどを求める内容です。なりすましや詐欺に使われるおそれがあるので、送ったり教えたりしないでください。困ったときは、メニューの「通報する」から知らせてください。",
  compensated:
    "お金や物を条件にした交際（パパ活・ママ活など）の話が出ています。Sakiniの規約で禁止しているので、応じないでください。誘われたときは、メニューの「通報する」から知らせてください。",
  external:
    "ほかのサービスや URL へ誘う内容です。そこでお金や投資の話が出たら、応じずにメニューの「通報する」から知らせてください。",
};

/** このメッセージに出す注意（お相手から届いたもので、運営が非表示にしていないものだけ）。なければ null */
export function messageCautionNote(message: ChatMessage, me: string): string | null {
  if (message.sender_id === me || message.hidden_at !== null || !message.caution) return null;
  return MESSAGE_CAUTION_NOTES[message.caution];
}

/** 1通の長さの上限（DB の messages.body の制約と同じ） */
export const MESSAGE_MAX_LENGTH = 2000;

/**
 * 1回に読むメッセージの数。最初は新しいほうからこの数だけ読み、前の分は「前のメッセージを読む」で足す
 * （設計判断 253。はじめに出す量を減らして、画面を軽くする）
 */
export const CHAT_PAGE_SIZE = 50;

/**
 * 取り直しを始める時刻：お相手から届いた最後のメッセージ（なければ、読んである最初のもの）。
 * 自分の送った分を起点にすると、接続が切れている間にお相手から届いた、それより前のものを取りこぼす
 */
export function chatCatchUpSince(messages: ChatMessage[], me: string): string | null {
  return (messages.findLast((m) => m.sender_id !== me) ?? messages[0])?.created_at ?? null;
}

/** 届いたメッセージを、重複を除いて時刻順に加える（新しいものがなければ元の配列のまま） */
export function mergeChatMessages(prev: ChatMessage[], rows: ChatMessage[]): ChatMessage[] {
  const known = new Set(prev.map((m) => m.id));
  const fresh = rows.filter((r) => !known.has(r.id));
  if (fresh.length === 0) return prev;
  return [...prev, ...fresh].sort(
    (x, y) => new Date(x.created_at).getTime() - new Date(y.created_at).getTime(),
  );
}

/** 運営が非表示にした・元に戻したメッセージを差し替える */
export function replaceChatMessage(prev: ChatMessage[], row: ChatMessage): ChatMessage[] {
  return prev.map((m) => (m.id === row.id ? { ...m, ...row } : m));
}

/** 最初のメッセージの例（タップで入力欄に入る） */
export function firstMessageIdeas(myName: string, counterpartName: string): string[] {
  return [
    `はじめまして、${myName}です！AIどうしの会話を読んで、${counterpartName}さんと話してみたいと思いました。よろしくお願いします😊`,
    `はじめまして！${counterpartName}さんは、お休みの日はどんなふうに過ごすことが多いですか？`,
    "マッチングありがとうございます！AIどうしが盛り上がっていた話、ぜひ本人どうしでも聞かせてください。",
  ];
}

/** 送れなかったときの文言（DB のエラーの hint と code から。回数の制限は hint が rate_limited） */
export function messageSendErrorText(error: {
  hint?: string | null;
  code?: string | null;
}): string {
  if (error.hint === "rate_limited") {
    return "続けて送信しています。少し時間をおいてから送ってください。";
  }
  if (error.code === "42501") {
    return "この本マッチングは終了しているため、メッセージを送れません。";
  }
  return "送信できませんでした。通信状態を確認して、もう一度お試しください。";
}

/**
 * 本マッチングを終える（やり取りのメニュー。Web とアプリで共通。設計判断 81）。
 * 終えるとお互いにメッセージを送れなくなる。お相手には「この本マッチングは終了しました」とだけ出す
 */
export const END_MATCH_TEXT = {
  action: "本マッチングを終える",
  confirm: (name: string) =>
    `${name}さんとの本マッチングを終えますか？お互いにメッセージを送れなくなります（これまでのメッセージは残ります）。${name}さんには「この本マッチングは終了しました」とだけ表示され、理由は伝わりません。`,
  note: "通報ではないので、運営には知らせません。困ったことがあったときは「通報する」から知らせてください。",
  submit: "終える",
  done: "本マッチングを終えました。",
  failed: "本マッチングを終えられませんでした。",
} as const;
