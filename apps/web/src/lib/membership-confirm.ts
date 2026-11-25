/** 有料会員の申し込みの直前の確認の画面（最終確認画面。特定商取引法 第12条の6。設計判断 110） */
export const MEMBERSHIP_CONFIRM_PATH = "/membership/confirm";

/** 最終確認画面の URL（申し込みの後に戻る画面を付ける）。ブラウザでも使うので、サーバーだけの処理は置かない */
export function membershipConfirmUrl(returnTo?: string): string {
  return returnTo
    ? `${MEMBERSHIP_CONFIRM_PATH}?returnTo=${encodeURIComponent(returnTo)}`
    : MEMBERSHIP_CONFIRM_PATH;
}
