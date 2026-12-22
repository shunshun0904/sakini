/** お相手のプロフィールの文言（設計判断 243。Web と Expo で共通） */
export const COUNTERPART_PROFILE_TEXT = {
  priorities: "大切にしていること",
  marriage: "結婚についての考え",
  /** 写真を登録していない人。関係が終わって見えないときには出さない */
  noPhoto: "写真はまだありません",
  photo: (name: string, position: number) => `${name}さんの写真 ${position}`,
  openPhoto: (name: string, position: number) => `${name}さんの写真 ${position} を大きく見る`,
  close: "閉じる",
  previous: "前の写真",
  next: "次の写真",
} as const;

/** 自分の写真の並びと削除の文言（設計判断 243。Web と Expo で共通） */
export const OWN_PHOTO_TEXT = {
  first: "1枚目",
  makeFirst: "1枚目にする",
  makeFirstLabel: (position: number) => `プロフィール写真 ${position} を1枚目にする`,
  firstNote:
    "1枚目は、お相手の一覧やメッセージに出る写真です。審査待ちの間は、承認済みの写真のうち先頭のものが出ます。",
  makeFirstFailed: "1枚目を変えられませんでした。もう一度お試しください。",
  remove: "削除",
  removeLabel: (position: number) => `プロフィール写真 ${position} を削除`,
  confirm: (position: number) => `${position}枚目の写真を削除しますか？`,
  confirmNote: "削除すると元に戻せません。もう一度使うときは、登録と審査をやり直します。",
  submit: "削除する",
  cancel: "やめる",
  removeFailed: "削除できませんでした。",
} as const;

/** 選んだ写真を先頭にし、残りはいまの順のまま並べる（DB の set_first_photo と同じ） */
export function withFirstPhoto<T extends { id: string }>(photos: readonly T[], id: string): T[] {
  const first = photos.find((p) => p.id === id);
  return first ? [first, ...photos.filter((p) => p.id !== id)] : [...photos];
}
