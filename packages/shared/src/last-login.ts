import { OAUTH_LOGIN_PROVIDERS, type OAuthLoginProvider } from "./login";

/**
 * 前回のログインの方法（Web とアプリで同じ決まり。設計判断 216）。
 * どのサービスのアカウントでログインしたかを忘れて、別の方法で入り、新しいアカウントを作ってしまうのを防ぐ。
 * - ログインの画面の上に「前回は◯◯でログインしました。」と出し、そのボタンの上に「前回のログイン」の印を付ける
 *   （ボタンの並びは変えない）
 * - 前回と違う方法で入って新しいアカウントができた（同意の画面・メールアドレスの登録の画面に来た）ときは、
 *   前回の方法でログインし直すよう注意を出す
 * - 覚えるのは方法の名前だけ（メールアドレスなどは覚えない）。サーバーの DB には残さず、その端末だけに残す
 *   （Web はブラウザの Cookie、アプリは端末の安全な保存場所）
 * - いまは有効にしていない方法（設定で止めたサービス）は出さない。電話番号（SMS）のログインは作らない（設計判断 217）
 */
export const LOGIN_METHODS = ["email", ...OAUTH_LOGIN_PROVIDERS] as const;

export type LoginMethod = (typeof LOGIN_METHODS)[number];

export function isLoginMethod(value: unknown): value is LoginMethod {
  return typeof value === "string" && (LOGIN_METHODS as readonly string[]).includes(value);
}

/**
 * 覚えている前回のログイン。
 * - last：最後にログインした方法
 * - previous：last の前に別の方法でログインしていたときの、その方法。新しいアカウントの登録を始めたところ（同意の前）で
 *   注意を出すために残し、同意が済んだら消す（settleLastLogin）
 */
export type LastLogin = {
  last: LoginMethod;
  previous: LoginMethod | null;
};

/** 前回のログインを覚えておく Cookie（Web）。値は「line」や「google.line」（last と previous を . でつなぐ） */
export const LAST_LOGIN_COOKIE = "sakini_last_login";

/** 前回のログインを覚えておく長さ（秒。1年。ログインのたびに延びる） */
export const LAST_LOGIN_MAX_AGE_SECONDS = 365 * 24 * 60 * 60;

/** Cookie などにしまった値を読む。形が違えば null（何も出さない） */
export function parseLastLogin(value: string | null | undefined): LastLogin | null {
  if (!value) return null;
  const [last, previous, ...rest] = value.split(".");
  if (rest.length > 0 || !isLoginMethod(last)) return null;
  return { last, previous: isLoginMethod(previous) && previous !== last ? previous : null };
}

export function serializeLastLogin(state: LastLogin): string {
  return state.previous ? `${state.last}.${state.previous}` : state.last;
}

/**
 * ログインできたときに覚え直す。前回と同じ方法なら previous はそのまま（登録の途中で入り直しても注意を出し続ける）、
 * 違う方法なら、前回の方法を previous に移す
 */
export function recordLogin(state: LastLogin | null, method: LoginMethod): LastLogin {
  if (!state) return { last: method, previous: null };
  if (state.last === method) return state;
  return { last: method, previous: state.last };
}

/** 登録の同意が済んだ（このアカウントで続けると決まった）ので、前の方法を忘れる */
export function settleLastLogin(state: LastLogin | null): LastLogin | null {
  return state?.previous ? { last: state.last, previous: null } : state;
}

/**
 * 注意から「ログアウトして◯◯でログインし直す」を選んだ。前の方法を前回のログインに戻す
 * （ログインの画面で、前の方法の案内と印が出る）
 */
export function switchBackLastLogin(state: LastLogin | null): LastLogin | null {
  return state?.previous ? { last: state.previous, previous: null } : state;
}

/** その方法がいま使えるか（メールはいつも使える。ほかは、設定で有効にしたサービスだけ） */
export function isLoginMethodEnabled(
  method: LoginMethod,
  enabledProviders: readonly OAuthLoginProvider[],
): boolean {
  return method === "email" || (enabledProviders as readonly string[]).includes(method);
}

/** ログインの画面に出す前回の方法（いま使えない方法なら出さない） */
export function lastLoginToShow(
  state: LastLogin | null,
  enabledProviders: readonly OAuthLoginProvider[],
): LoginMethod | null {
  return state && isLoginMethodEnabled(state.last, enabledProviders) ? state.last : null;
}

/**
 * 同意の画面・メールアドレスの登録の画面で、別のアカウントの注意に出す前の方法。
 * 前回と違う方法でログインして、新しいアカウントの登録を始めたときだけ（規約の改定の同意では出さない。呼ぶ側で分ける）。
 * 前の方法がいま使えなければ出さない（ログインし直せないため）
 */
export function previousLoginToWarn(
  state: LastLogin | null,
  enabledProviders: readonly OAuthLoginProvider[],
): LoginMethod | null {
  return state?.previous && isLoginMethodEnabled(state.previous, enabledProviders)
    ? state.previous
    : null;
}

/** 方法の呼び名と、ログインの言い方（Apple は「サインイン」。ボタンの文言に合わせる。設計判断 215） */
const LOGIN_METHOD_WORDS: Readonly<Record<LoginMethod, { name: string; verb: string }>> = {
  email: { name: "メールアドレス", verb: "ログイン" },
  line: { name: "LINE", verb: "ログイン" },
  apple: { name: "Apple", verb: "サインイン" },
  google: { name: "Google", verb: "ログイン" },
  x: { name: "X", verb: "ログイン" },
  facebook: { name: "Facebook", verb: "ログイン" },
};

export const LAST_LOGIN_TEXT = {
  /** 前回の方法のボタンの上に付ける印 */
  badge: "前回のログイン",
  /** ログインの画面の上に出す案内 */
  notice(method: LoginMethod): string {
    const { name, verb } = LOGIN_METHOD_WORDS[method];
    return `前回は${name}で${verb}しました。`;
  },
  /** 前回と違う方法で入り、新しいアカウントの登録を始めたときの注意 */
  otherAccount(previous: LoginMethod): string {
    const { name, verb } = LOGIN_METHOD_WORDS[previous];
    return `前回は${name}で${verb}していました。前のアカウントを使うときは、ログアウトして${name}で${verb}し直してください。`;
  },
  /** 注意に添えるボタン */
  switchBack(previous: LoginMethod): string {
    const { name, verb } = LOGIN_METHOD_WORDS[previous];
    return `ログアウトして${name}で${verb}し直す`;
  },
} as const;
