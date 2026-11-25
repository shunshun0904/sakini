/**
 * アプリで開く Web の URL（Android の App Links と iOS のユニバーサルリンク。設計判断 99）。
 * 招待リンクと、メールに載せる画面だけにする。支払いへ行き着く画面（料金プランなど）は入れない（設計判断 70）。
 * アプリが入っていなければ、これまでどおりブラウザで開く。
 */

/** この道のりと同じときだけ、アプリで開く */
export const APP_LINK_EXACT_PATHS = ["/home", "/proposals", "/messages", "/settings"] as const;

/** この道のりで始まるときに、アプリで開く */
export const APP_LINK_PATH_PREFIXES = ["/invite/", "/proposals/", "/messages/"] as const;

/** Web の道のりを、アプリで開くか */
export function opensInApp(pathname: string): boolean {
  return (
    (APP_LINK_EXACT_PATHS as readonly string[]).includes(pathname) ||
    APP_LINK_PATH_PREFIXES.some(
      (prefix) => pathname.startsWith(prefix) && pathname.length > prefix.length,
    )
  );
}
