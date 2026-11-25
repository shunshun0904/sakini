/** ログインの入力の整え方と、失敗したときの文言（Web のログイン画面とそろえる） */

/** 確認コードを整える（前後の空白を除き、全角の数字を半角にする） */
export function normalizeCode(input: string): string {
  return input
    .trim()
    .replace(/[０-９]/g, (digit) => String.fromCharCode(digit.charCodeAt(0) - 0xfee0))
    .replace(/\s+/g, "");
}

export function isValidCode(code: string): boolean {
  return /^\d{6}$/.test(code);
}

/** ロボットによる操作でないことの確認（CAPTCHA。設計判断 109）ができなかったときの文言 */
export const CAPTCHA_ERROR_MESSAGE =
  "ロボットによる操作でないことを確かめられませんでした。通信を確かめてから、もう一度お試しください。";

/** Supabase の Auth が、CAPTCHA のトークンがない・正しくないときに返すコード */
const CAPTCHA_FAILED = "captcha_failed";

export function sendCodeErrorMessage(status: number | undefined, code?: string): string {
  if (code === CAPTCHA_FAILED) return CAPTCHA_ERROR_MESSAGE;
  return status === 429
    ? "メールの送信が続いたため、少し時間をおいてからお試しください。"
    : "メールを送れませんでした。メールアドレスを確認してください。";
}

export const VERIFY_ERROR_MESSAGE = "確認コードが正しくないか、有効期限が切れています。";

/** 審査用のログイン（パスワード。設計判断 76）で失敗したときの文言 */
export function passwordLoginErrorMessage(status: number | undefined, code?: string): string {
  if (code === CAPTCHA_FAILED) return CAPTCHA_ERROR_MESSAGE;
  return status === 429
    ? "続けて失敗したため、少し時間をおいてからお試しください。"
    : "メールアドレスかパスワードが正しくありません。";
}
