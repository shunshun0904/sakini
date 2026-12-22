import { PATHS } from "./onboarding";

/**
 * スマホアプリから開く Web の画面（設計判断 70）。
 * アプリは、ここに挙げた画面だけを、上下のメニューを出さない「アプリ用の表示」（?view=app）で開く。
 * ストアの決まりで、アプリからストアの課金以外の支払いへ導けないため（リンク先から支払いに行き着くのも不可）、
 * アプリ用の表示には、料金プランや有料会員の申し込みへのリンクを置かない。
 * ログイン後の画面（ホーム・提案・メッセージ・マイページ・登録の手続き）は、アプリから開かない。
 */
export const APP_WEB_PAGES = [
  PATHS.terms,
  PATHS.privacy,
  PATHS.about,
  PATHS.contact,
  PATHS.safety,
  PATHS.accountDeletion,
  PATHS.help,
] as const;
export type AppWebPage = (typeof APP_WEB_PAGES)[number];

/** アプリ用の表示を求めるクエリの名前と値（?view=app） */
export const APP_VIEW_PARAM = "view";
export const APP_VIEW_VALUE = "app";

export function isAppWebPage(pathname: string): pathname is AppWebPage {
  return (APP_WEB_PAGES as readonly string[]).includes(pathname);
}

/** アプリ用の表示で開くときのパス（例：/terms?view=app） */
export function appViewPath(page: AppWebPage): string {
  return `${page}?${APP_VIEW_PARAM}=${APP_VIEW_VALUE}`;
}

/** クエリの読み取り（URLSearchParams がこの形を満たす。DOM や Node.js の型に頼らないため） */
type QueryReader = { get(name: string): string | null };

/**
 * このパスとクエリが、アプリ用の表示を求めているか。決めた画面で ?view=app のときだけ。
 * 末尾の「/」は無視する（/terms/ も /terms と同じ）。
 */
export function wantsAppView(pathname: string, searchParams: QueryReader): boolean {
  const path = pathname.length > 1 ? pathname.replace(/\/+$/, "") : pathname;
  return isAppWebPage(path) && searchParams.get(APP_VIEW_PARAM) === APP_VIEW_VALUE;
}
