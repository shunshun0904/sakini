/**
 * メールのログイン（確認コードとリンク）の決まりと文言（Web とアプリで同じ。設計判断 183）。
 *
 * 確認コードは8桁（Supabase の Auth の設定。本番はダッシュボードで 8 にする。docs/deployment.md）。
 * コードの確かめは Supabase の窓口へ直接も送れるため、こちらのサーバーで入れ間違いを数えても総当たりは止められない。
 * 桁を6から8に増やし、当てずっぽうで当たる見込みを100分の1にする
 */
export const LOGIN_CODE_DIGITS = 8;

/**
 * 入力として受け付ける確認コードの形（数字の6〜10桁。Supabase で選べる桁数）。正しいかは Supabase が確かめる。
 * 桁数を変えたあとも、変える前に送ったメールのコード（有効期限は1時間）を入れられるようにする
 */
export const LOGIN_CODE_PATTERN = "[0-9]{6,10}";

/** 確認コードの入力欄に入る文字数の上限 */
export const LOGIN_CODE_MAX_LENGTH = 10;

export function isLoginCodeFormat(code: string): boolean {
  return new RegExp(`^${LOGIN_CODE_PATTERN}$`).test(code);
}

export const LOGIN_TEXT = {
  codeLabel: `確認コード（${LOGIN_CODE_DIGITS}桁）`,
  codeHelp: `メールに記載の${LOGIN_CODE_DIGITS}桁のコードを入力してください。`,
  codeFormat: `メールに記載の${LOGIN_CODE_DIGITS}桁の数字を入力してください。`,
  codeInvalid: "確認コードが正しくないか、有効期限が切れています。",
  /**
   * コードやリンクの確かめが続き、Supabase の回数の上限（同じ IP から1時間に360回など）に当たった（429）。
   * 正しいコード・リンクでも、時間をおくまでは入れない
   */
  verifyRateLimited: "確認が続いたため、少し時間をおいてからお試しください。",
} as const;

/** 確認コードで入れなかったときの文言（Supabase の Auth が返した状態の番号から） */
export function verifyCodeErrorText(status: number | undefined): string {
  return status === 429 ? LOGIN_TEXT.verifyRateLimited : LOGIN_TEXT.codeInvalid;
}

/**
 * メールのリンクを開いた画面（Web の /auth/confirm。設計判断 183）。
 * 開いただけでは確かめず、ボタンを押してから、利用者のブラウザが Supabase に確かめる
 * （メールの安全確認の仕組みが先にリンクを開いても使えなくならない。確かめる回数は利用者の IP ごとに数えられる）
 */
export const LOGIN_LINK_TEXT = {
  loginTitle: "Sakiniにログイン",
  loginLead: "下のボタンを押すと、ログインが完了します。",
  loginButton: "ログインする",
  emailChangeTitle: "メールアドレスの変更",
  emailChangeLead: "下のボタンを押すと、メールアドレスの変更が完了します。",
  emailChangeButton: "メールアドレスを変更する",
  /** メールアドレスのない人の登録（設計判断 211。メールのリンクに purpose=register が付く） */
  emailRegisterTitle: "メールアドレスの登録",
  emailRegisterLead: "下のボタンを押すと、メールアドレスの登録が完了します。",
  emailRegisterButton: "メールアドレスを登録する",
  /** 通信が切れた・Supabase が応えないなど（リンクはまだ使えるかもしれないので、同じ画面でやり直せる） */
  failed: "確認できませんでした。通信の状態を確かめて、もう一度お試しください。",
} as const;

/**
 * Google でのログイン（Web とアプリで同じ。設計判断 210）。
 * Google の画面でキャンセルして戻ったときは、何も知らせない（isOAuthCancel）
 */
export const GOOGLE_LOGIN_TEXT = {
  divider: "または",
  button: "Googleアカウントで続ける",
  /** Google の画面へ移れなかった（Web は Supabase に断られた・アプリはブラウザを開けなかった） */
  startFailed: "Googleでのログインを始められませんでした。",
  /** 戻ってきたが、ログインできなかった（期限切れ・通信の失敗・利用停止など） */
  failed: "Googleでのログインに失敗しました。もう一度お試しください。",
} as const;

/**
 * Google のログインの画面に付ける値。アカウントを毎回選んでもらう
 * （仕事用などの別のアカウントで、知らずに登録しないように。Supabase がそのまま Google に渡す）
 */
export const GOOGLE_OAUTH_QUERY_PARAMS = { prompt: "select_account" } as const;

/**
 * Google の画面でキャンセルして戻ってきたか。Supabase は、Google から断られたときに error=access_denied だけを付けて戻す。
 * 利用停止・登録の停止など Supabase が断ったときは、error_code（user_banned など）も付くので、キャンセルとは見なさない
 */
export function isOAuthCancel(
  error: string | null | undefined,
  errorCode: string | null | undefined,
): boolean {
  return error === "access_denied" && !errorCode;
}
