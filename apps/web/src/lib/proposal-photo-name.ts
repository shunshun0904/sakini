/**
 * お相手の写真の名前（View Transitions）。カードとプロフィールの画面、その読み込み中の枠で同じ名前にすると、
 * 画面を切り替えるときに、写真がカードからプロフィールの大きな写真へそのまま広がる（設計判断 116・239）
 */
export function proposalPhotoName(proposalId: string): string {
  return `proposal-photo-${proposalId}`;
}
