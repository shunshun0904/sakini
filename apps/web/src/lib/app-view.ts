import { headers } from "next/headers";
import { APP_VIEW_VALUE } from "@sakini/shared";

/**
 * スマホアプリ用の表示（設計判断 70）。proxy.ts が、決めた画面（規約・プライバシーポリシー・運営者情報・
 * お問い合わせ）に ?view=app が付いているときだけ、この見出しをリクエストに載せる。
 * 外から送られた同じ名前の見出しは、proxy.ts が消してから載せ直す。
 */
export const APP_VIEW_HEADER = "x-sakini-view";

/** この画面を、アプリ用の表示（上下のメニューを出さない。料金プランなどへのリンクを置かない）で描くか */
export async function isAppView(): Promise<boolean> {
  return (await headers()).get(APP_VIEW_HEADER) === APP_VIEW_VALUE;
}
