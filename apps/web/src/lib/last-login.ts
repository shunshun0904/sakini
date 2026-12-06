import {
  LAST_LOGIN_COOKIE,
  LAST_LOGIN_MAX_AGE_SECONDS,
  parseLastLogin,
  recordLogin,
  serializeLastLogin,
  type LastLogin,
  type LoginMethod,
} from "@sakini/shared";

/**
 * 前回のログインの方法を覚える Cookie（設計判断 216）。
 * サーバー（ほかのサービスのアカウントから戻ったとき・同意・ログアウト・退会）とブラウザ（メールの確認コード・リンクで
 * ログインできたとき）の両方で書くため、httpOnly にしない（中身はログインの方法の名前だけ。メールアドレスなどは入れない）
 */
export function lastLoginCookieOptions(secure: boolean) {
  return {
    httpOnly: false,
    sameSite: "lax" as const,
    secure,
    path: "/",
    maxAge: LAST_LOGIN_MAX_AGE_SECONDS,
  };
}

type CookieReader = { get(name: string): { value: string } | undefined };

type CookieWriter = CookieReader & {
  set(name: string, value: string, options: ReturnType<typeof lastLoginCookieOptions>): unknown;
  delete(name: string): unknown;
};

/** サーバー（Server Component・Route Handler の cookies()）で読む */
export function readLastLogin(cookies: CookieReader): LastLogin | null {
  return parseLastLogin(cookies.get(LAST_LOGIN_COOKIE)?.value);
}

/** ログインできた方法を覚える（Route Handler。覚える長さも、ログインのたびに延ばす） */
export function rememberLogin(cookies: CookieWriter, method: LoginMethod, secure: boolean): void {
  const state = recordLogin(readLastLogin(cookies), method);
  cookies.set(LAST_LOGIN_COOKIE, serializeLastLogin(state), lastLoginCookieOptions(secure));
}

/** 覚えている前回のログインを変える（Route Handler）。変わらなければ書かない。null になったら消す */
export function updateLastLogin(
  cookies: CookieWriter,
  update: (state: LastLogin | null) => LastLogin | null,
  secure: boolean,
): void {
  const current = readLastLogin(cookies);
  const next = update(current);
  if (next === null) {
    forgetLastLogin(cookies);
    return;
  }
  if (current && serializeLastLogin(current) === serializeLastLogin(next)) return;
  cookies.set(LAST_LOGIN_COOKIE, serializeLastLogin(next), lastLoginCookieOptions(secure));
}

/** 前回のログインを忘れる（退会したとき。アカウントはもうないため） */
export function forgetLastLogin(cookies: CookieWriter): void {
  if (cookies.get(LAST_LOGIN_COOKIE)) cookies.delete(LAST_LOGIN_COOKIE);
}

/** ブラウザの document.cookie の文字列から読む */
export function lastLoginFromCookieString(cookie: string): LastLogin | null {
  for (const part of cookie.split(";")) {
    const separator = part.indexOf("=");
    if (separator < 0 || part.slice(0, separator).trim() !== LAST_LOGIN_COOKIE) continue;
    try {
      return parseLastLogin(decodeURIComponent(part.slice(separator + 1).trim()));
    } catch {
      return null;
    }
  }
  return null;
}

/** ブラウザの document.cookie に書く文字列（サーバーが書くときと同じ属性） */
export function lastLoginCookieString(state: LastLogin, secure: boolean): string {
  return [
    `${LAST_LOGIN_COOKIE}=${serializeLastLogin(state)}`,
    "Path=/",
    `Max-Age=${LAST_LOGIN_MAX_AGE_SECONDS}`,
    "SameSite=Lax",
    ...(secure ? ["Secure"] : []),
  ].join("; ");
}

/** ブラウザで、メールの確認コード・リンクでログインできたときに覚える */
export function rememberLoginInBrowser(method: LoginMethod): void {
  if (typeof document === "undefined") return;
  const state = recordLogin(lastLoginFromCookieString(document.cookie), method);
  document.cookie = lastLoginCookieString(state, window.location.protocol === "https:");
}
