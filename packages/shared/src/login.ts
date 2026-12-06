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
 * ほかのサービスのアカウントでのログイン（Web とアプリで同じ。設計判断 210・212・213・214・215）。
 * 画面には、メールの欄の下に「または」と、この順でボタンを並べる（設定で有効にしたものだけ）。
 * Apple は2番目に置く（Apple のヒューマンインターフェイスガイドラインは、Apple でサインインのボタンを、ほかのログインの
 * ボタンより目立たなくしないよう求めている。スクロールしなくても見える位置にする）。
 * 相手の画面でキャンセルして戻ったときは、何も知らせない（isOAuthCancel）
 */
export const OAUTH_LOGIN_PROVIDERS = ["line", "apple", "google", "x", "facebook"] as const;

export type OAuthLoginProvider = (typeof OAUTH_LOGIN_PROVIDERS)[number];

export function isOAuthLoginProvider(value: unknown): value is OAuthLoginProvider {
  return typeof value === "string" && (OAUTH_LOGIN_PROVIDERS as readonly string[]).includes(value);
}

/** メールの欄とボタンの間の区切り */
export const OAUTH_DIVIDER_TEXT = "または";

export type OAuthLoginText = {
  button: string;
  /** 相手の画面へ移れなかった（Web は Supabase に断られた・アプリはブラウザを開けなかった） */
  startFailed: string;
  /** 戻ってきたが、ログインできなかった（期限切れ・通信の失敗・利用停止など） */
  failed: string;
};

/** Google でのログイン（設計判断 210） */
export const GOOGLE_LOGIN_TEXT = {
  button: "Googleアカウントで続ける",
  startFailed: "Googleでのログインを始められませんでした。",
  failed: "Googleでのログインに失敗しました。もう一度お試しください。",
} as const satisfies OAuthLoginText;

/** LINE でのログイン（設計判断 212）。ボタンの文言は、LINE のログインボタンのデザインガイドラインが勧める形 */
export const LINE_LOGIN_TEXT = {
  button: "LINEでログイン",
  startFailed: "LINEでのログインを始められませんでした。",
  failed: "LINEでのログインに失敗しました。もう一度お試しください。",
} as const satisfies OAuthLoginText;

/** X でのログイン（設計判断 213） */
export const X_LOGIN_TEXT = {
  button: "Xでログイン",
  startFailed: "Xでのログインを始められませんでした。",
  failed: "Xでのログインに失敗しました。もう一度お試しください。",
} as const satisfies OAuthLoginText;

/**
 * Facebook でのログイン（設計判断 214。Instagram の代わり）。ボタンの文言は、Meta が勧める「Login with Facebook」
 * 「Continue with Facebook」のうち、LINE・X とそろう前の形
 */
export const FACEBOOK_LOGIN_TEXT = {
  button: "Facebookでログイン",
  startFailed: "Facebookでのログインを始められませんでした。",
  failed: "Facebookでのログインに失敗しました。もう一度お試しください。",
} as const satisfies OAuthLoginText;

/**
 * Apple でのサインイン（設計判断 215）。Apple のヒューマンインターフェイスガイドラインは、ボタンの文言を
 * 「Sign in with Apple」「Sign up with Apple」「Continue with Apple」のどれかにするよう求めている。日本語は、Apple の日本語の
 * ページの呼び名「Appleでサインイン」に合わせ、ほかのボタンの「ログイン」とはそろえない
 */
export const APPLE_LOGIN_TEXT = {
  button: "Appleでサインイン",
  startFailed: "Appleでのサインインを始められませんでした。",
  failed: "Appleでのサインインに失敗しました。もう一度お試しください。",
} as const satisfies OAuthLoginText;

export const OAUTH_LOGIN_TEXT: Readonly<Record<OAuthLoginProvider, OAuthLoginText>> = {
  line: LINE_LOGIN_TEXT,
  apple: APPLE_LOGIN_TEXT,
  google: GOOGLE_LOGIN_TEXT,
  x: X_LOGIN_TEXT,
  facebook: FACEBOOK_LOGIN_TEXT,
};

/** どのサービスから戻ったか分からないときの、ログインの失敗の文言 */
export const OAUTH_FAILED_TEXT = "ログインに失敗しました。もう一度お試しください。";

/**
 * Supabase の Auth でのプロバイダーの名前。LINE は Supabase に組み込みがないため、カスタムの連携（OAuth2）を
 * 識別子 custom:line で作る（docs/deployment.md の「LINE ログイン」）。X は組み込みの OAuth 2.0 の x
 * （twitter は古い OAuth 1.0a の方で、使わない）。Facebook・Apple は組み込みの facebook・apple
 */
export const OAUTH_PROVIDER_ID = {
  line: "custom:line",
  apple: "apple",
  google: "google",
  x: "x",
  facebook: "facebook",
} as const satisfies Record<OAuthLoginProvider, string>;

/**
 * 相手のログインの画面に付ける値（Supabase がそのまま相手に渡す）。
 * - Google：アカウントを毎回選んでもらう（仕事用などの別のアカウントで、知らずに登録しないように）
 * - LINE：付けない（LINE のアカウントはふつう1人に1つ。LINE アプリにログインしていれば、そのまま自動でログインできる）
 * - X：付けない（X の資料の認可の画面の例にあるのは、Supabase が付ける値だけ）
 * - Facebook：付けない（Supabase がメールアドレスの権限〔email〕を求める。断られた権限を聞き直す値などは使わない）
 * - Apple：付けない（Supabase が名前とメールアドレス〔name・email〕を求め、結果を Supabase へフォームで送らせる
 *   〔response_mode=form_post〕。Apple が名前を渡すのは、初めてのサインインのときだけ）
 */
export const OAUTH_QUERY_PARAMS: Readonly<
  Record<OAuthLoginProvider, Readonly<Record<string, string>>>
> = {
  line: {},
  apple: {},
  google: { prompt: "select_account" },
  x: {},
  facebook: {},
};

/**
 * 相手の画面でキャンセルして戻ってきたか。Supabase は、相手から断られたときに、相手の付けた error（と説明）だけを付けて戻す
 * （Google・X・Facebook は access_denied。LINE は資料に ACCESS_DENIED と access_denied の両方の書き方があるので、大文字小文字を
 * 区別しない。Facebook は error_code も付けることがあると言われるが、Supabase は相手の error_code を付けない。Supabase Auth の
 * ソースと E2E で確かめた。Apple は、資料では user_cancelled_authorize。手元からは Apple に届かないので、E2E では確かめていない）。
 * 利用停止・登録の停止など Supabase が断ったときは、error_code（user_banned など）も付くので、キャンセルとは見なさない
 */
const OAUTH_CANCEL_ERRORS: ReadonlySet<string> = new Set([
  "access_denied",
  "user_cancelled_authorize",
]);

export function isOAuthCancel(
  error: string | null | undefined,
  errorCode: string | null | undefined,
): boolean {
  return !!error && OAUTH_CANCEL_ERRORS.has(error.toLowerCase()) && !errorCode;
}
