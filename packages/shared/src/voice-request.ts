/**
 * 「私らしくない」（設計判断 251）。自分のAIの発言を読んだ本人が、「こう言ってほしい」を1行残す。
 * 夜にあなたのAIを作り直すとき、話し方へ入れる（新しいお相手との会話から使う。いま話しているお相手とは、
 * 最後まで同じ人物像で話す）。お相手の画面には出さない
 */
export const VOICE_REQUEST_MAX_LENGTH = 60;
/** 反映する数（新しいものから。DB の関数 add_voice_request と同じ） */
export const VOICE_REQUEST_MAX_ITEMS = 5;

export const VOICE_REQUEST_TEXT = {
  open: "私らしくない",
  /** 開くボタンの読み上げ（どの発言かが分かるように、発言の始めを入れる） */
  openLabel: (content: string) =>
    `「${content.length > 20 ? `${content.slice(0, 20)}…` : content}」は私らしくない`,
  label: "私なら、こう言う",
  placeholder: "例：もう少しくだけた感じで話してほしい",
  help: `${VOICE_REQUEST_MAX_LENGTH}字まで。お相手には見えません。お相手の名前や連絡先は書かないでください。`,
  submit: "あなたのAIに伝える",
  cancel: "やめる",
  done: "伝えました。新しいお相手との会話から反映します。",
  saved: "希望を伝えました",
  failed: "保存できませんでした。",
  empty: "どう言ってほしいかを入力してください",
  tooLong: `${VOICE_REQUEST_MAX_LENGTH}字以内で入力してください`,
  notFound: "この発言には残せません。画面を読み込み直してください。",
  listTitle: "あなたのAIに伝えた希望",
  listNote: `会話の「私らしくない」から残した希望です。新しい${VOICE_REQUEST_MAX_ITEMS}つまでを、話し方の参考にします。お相手には見えません。`,
  remove: "消す",
  removeLabel: (request: string) => `「${request}」を消す`,
} as const;

/** 残した希望の1行（画面に出す形） */
export type VoiceRequestItem = { id: string; request: string };
