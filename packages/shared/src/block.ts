/**
 * ブロックと、さがすで非表示（設計判断 182。Web とアプリで共通の文言）。
 * - ブロック：お互いのさがすに出なくなり、以後この2人をペアにしない（毎晩のAIマッチングも）。成立中の本マッチングは
 *   終わり、返事待ちの提案は期限切れになる。相手には知らせない。設定の「ブロック・非表示にした人」から解除できる
 *   （終えた本マッチングと、期限切れにした提案は戻らない）
 * - さがすで非表示：自分のさがすの一覧に出さないだけ（相手の一覧と、毎晩のAIマッチングは変えない）。
 *   設定から表示に戻せる。知り合いと気づいたら、そこからブロックに替えられる
 */

/** 通報とブロックを出す場所。match：提案と本マッチング（メッセージ）、discover：さがすの一覧 */
export type SafetyContext = "match" | "discover";

/** 通報とブロックの文言（components/safety-actions。提案・メッセージ・さがすで共通） */
export const SAFETY_TEXT = {
  report: "通報する",
  block: "ブロックする",
  cancel: "やめる",
  reportLegend: (name: string) => `${name}さんを通報する理由`,
  reportHelp: "運営だけが確認します。相手に通報したことは伝わりません。",
  /** 通報の画面の、一緒にブロックするかのチェック */
  alsoBlock: {
    match: "この方をブロックする（メッセージは終了し、今後ペアになりません）",
    discover: "この方をブロックする（お互いのさがすに出なくなり、今後ペアになりません）",
  } satisfies Record<SafetyContext, string>,
  /** ブロックの確かめ */
  blockConfirm: {
    match: (name: string) =>
      `${name}さんをブロックしますか？メッセージは終了し、今後この方とはペアになりません。相手にブロックしたことは通知されません。`,
    discover: (name: string) =>
      `${name}さんをブロックしますか？お互いのさがすに出なくなり、今後この方とはペアになりません。相手にブロックしたことは通知されません。`,
  } satisfies Record<SafetyContext, (name: string) => string>,
  blocked: "ブロックしました。今後この方とはペアになりません。",
  reportedAndBlocked: "通報を受け付け、ブロックしました。運営が内容を確認します。",
  reported: "通報を受け付けました。運営が内容を確認します。",
  reportFailed: "送信できませんでした。",
  blockFailed: "ブロックできませんでした。",
} as const;

/** 文の中の呼び方（ニックネームがなければ「この方」） */
function who(name: string | null): string {
  return name ? `${name}さん` : "この方";
}

/** 設定の「ブロック・非表示にした人」の文言（Web の /settings/blocks とアプリの画面で共通） */
export const BLOCK_LIST_TEXT = {
  title: "ブロック・非表示にした人",
  /** 設定の画面からのリンクの説明 */
  settingsDescription:
    "ブロックの解除と、さがすで非表示にした人を表示に戻すのは、ここからできます。",
  blocksTitle: "ブロックした人",
  blocksLead:
    "お互いのさがすに出ず、ペアになりません。ブロックしたことは、相手に通知していません。",
  blocksEmpty: "ブロックした人はいません。",
  blockedAt: (date: string) => `${date}にブロック`,
  unblock: "解除する",
  unblockConfirm: (name: string | null) =>
    `${who(name)}のブロックを解除しますか？さがすや毎晩のAIマッチングで、またお相手になることがあります。終えた本マッチングと、期限切れになった提案は戻りません。解除したことは、相手に通知されません。`,
  unblocked: (name: string | null) => `${who(name)}のブロックを解除しました。`,
  hidesTitle: "さがすで非表示にした人",
  hidesLead:
    "あなたのさがすの一覧に出さないだけです。相手のさがすと、毎晩のAIマッチングは変わりません。知り合いだったときは、ブロックに替えられます。",
  hidesEmpty: "非表示にした人はいません。",
  hiddenAt: (date: string) => `${date}に非表示`,
  unhide: "表示に戻す",
  unhidden: (name: string | null) =>
    `${who(name)}を、さがすに表示します（その日の一覧に入っていれば出ます）。`,
  /** 非表示にした人をブロックに替える */
  blockHidden: "ブロックする",
  blockHiddenConfirm: (name: string | null) =>
    `${who(name)}をブロックしますか？お互いのさがすに出なくなり、今後この方とはペアになりません。相手にブロックしたことは通知されません。`,
  blockedHidden: (name: string | null) => `${who(name)}をブロックしました。`,
  /** ニックネームがないとき（運営が非表示にした名前など） */
  unknownName: "ニックネームなし",
  cancel: "やめる",
  loadFailed: "読み込めませんでした。もう一度お試しください。",
  actionFailed: "できませんでした。もう一度お試しください。",
} as const;

/** 一覧に出す名前（ニックネームがなければ「ニックネームなし」） */
export function listedName(displayName: string | null | undefined): string {
  return displayName?.trim() ? displayName : BLOCK_LIST_TEXT.unknownName;
}
