// チャットのメッセージの列と型は、アプリと同じものを使う（packages/shared/src/messages.ts）。
// サーバーの画面（最初の表示）とチャットの部品（Realtime・送信）の両方から読む
export { CHAT_MESSAGE_COLUMNS, type ChatMessage } from "@sakini/shared";
