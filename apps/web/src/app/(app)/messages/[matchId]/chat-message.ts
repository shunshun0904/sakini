/**
 * チャットのメッセージ。サーバーの画面（最初の表示）とチャットの部品（Realtime・送信）で同じ列を読む。
 * "use client" のファイルに置くと、サーバーの画面からは値として読めないため、ここに分けている。
 */
export type ChatMessage = {
  id: string;
  sender_id: string;
  body: string;
  created_at: string;
  /** 運営が非表示にした時刻。本文は DB で決まった文言に置き換わっている（設計判断 65） */
  hidden_at: string | null;
};

export const CHAT_MESSAGE_COLUMNS = "id, sender_id, body, created_at, hidden_at";
