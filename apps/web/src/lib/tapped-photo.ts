/**
 * 直前に押したお相手のカードの写真（設計判断 239）。プロフィールの画面の読み込み中の枠に、同じ写真をすぐ出して、
 * カードの写真がそのまま広がるようにする。この画面のメモリにだけ置き、保存も送信もしない
 */
let tapped: { proposalId: string; url: string } | null = null;

export function rememberTappedPhoto(proposalId: string, url: string | undefined): void {
  tapped = url ? { proposalId, url } : null;
}

export function tappedPhotoFor(proposalId: string): string | null {
  return tapped?.proposalId === proposalId ? tapped.url : null;
}
