/**
 * 「私らしくない」（設計判断 251）。自分のAIの発言を読んだ本人が、「こう言ってほしい」を1行残す。
 * 夜にあなたのAIを作り直すとき、話し方へ入れる（新しいお相手との会話から使う。いま話しているお相手とは、
 * 最後まで同じ人物像で話す）。お相手の画面には出さない
 */
export const VOICE_REQUEST_MAX_LENGTH = 60;
/** 反映する数（新しいものから。DB の関数 add_voice_request と同じ） */
export const VOICE_REQUEST_MAX_ITEMS = 5;

/**
 * 選ぶだけのボタン（設計判断 260）。押すと、欄に request の文が入る。どの文も、ワーカーが口調・絵文字・
 * 質問の多さとして必ず読み取れる言い方にする（engine/voice_settings.py。tests/test_voice_settings.py が、
 * この一覧を読んで確かめる）。topic が同じものは、どちらか1つだけを選べる
 */
export const VOICE_REQUEST_CHOICES = [
  { topic: "tone", label: "くだけて", request: "もっとくだけて話してほしい。" },
  { topic: "tone", label: "ていねいに", request: "もっとていねいに話してほしい。" },
  { topic: "emoji", label: "絵文字を減らす", request: "絵文字を減らしてほしい。" },
  { topic: "emoji", label: "絵文字を使う", request: "絵文字をもっと使ってほしい。" },
  { topic: "questions", label: "質問を減らす", request: "質問を減らしてほしい。" },
] as const;

export type VoiceRequestChoice = (typeof VOICE_REQUEST_CHOICES)[number];

/**
 * 選ぶだけのボタンを押したあとの欄の文。選んでいれば外し、選んでいなければ後ろに足す（同じ topic の
 * もう片方は外す）。自分で書いた文は消さない。字数を超えるときは null（ボタンを押せなくする）
 */
export function toggleVoiceRequestChoice(text: string, choice: VoiceRequestChoice): string | null {
  if (text.includes(choice.request)) return text.replace(choice.request, "").trim();
  const rest = VOICE_REQUEST_CHOICES.filter((c) => c.topic === choice.topic)
    .reduce((kept, c) => kept.replace(c.request, ""), text)
    .trim();
  const joined = rest === "" || /[。！？!?]$/.test(rest) ? rest : `${rest}。`;
  const next = `${joined}${choice.request}`;
  return next.length > VOICE_REQUEST_MAX_LENGTH ? null : next;
}

export const VOICE_REQUEST_TEXT = {
  open: "私らしくない",
  /** 開くボタンの読み上げ（どの発言かが分かるように、発言の始めを入れる） */
  openLabel: (content: string) =>
    `「${content.length > 20 ? `${content.slice(0, 20)}…` : content}」は私らしくない`,
  label: "私なら、こう言う",
  choicesLabel: "よくある希望",
  placeholder: "自分の言葉でも書けます",
  help: `${VOICE_REQUEST_MAX_LENGTH}字まで。お相手には見えません。`,
  submit: "あなたのAIに伝える",
  cancel: "やめる",
  done: "伝えました。新しいお相手との会話から反映します。",
  saved: "希望を伝えました",
  failed: "保存できませんでした。",
  empty: "どう言ってほしいかを入力してください",
  tooLong: `${VOICE_REQUEST_MAX_LENGTH}字以内で入力してください`,
  notFound: "この発言には残せません。画面を読み込み直してください。",
  listTitle: "あなたのAIに伝えた希望",
  listNote: `新しい${VOICE_REQUEST_MAX_ITEMS}つまでを、話し方の参考にします。`,
  remove: "消す",
  removeLabel: (request: string) => `「${request}」を消す`,
} as const;

/** 残した希望の1行（画面に出す形） */
export type VoiceRequestItem = { id: string; request: string };
