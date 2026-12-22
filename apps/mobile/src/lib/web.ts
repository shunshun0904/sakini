import { appViewPath, helpAppPath, type AppWebPage, type HelpTarget } from "@sakini/shared";
import * as WebBrowser from "expo-web-browser";

/**
 * Web の URL（パスを付ける）。メールのボタンの行き先（Web でのログイン）に使う。
 * アプリの中で Web の画面を開くときは、openWebPage を使う。
 */
export function webUrlFor(webUrl: string, path: string): string {
  return `${webUrl}${path.startsWith("/") ? path : `/${path}`}`;
}

/** アプリから開ける Web の画面の URL。上下のメニューを出さない「アプリ用の表示」（?view=app）にする */
export function webPageUrl(webUrl: string, page: AppWebPage): string {
  return webUrlFor(webUrl, appViewPath(page));
}

/**
 * Web の画面をアプリの中のブラウザで開く（設計判断 70）。開けるのは、規約・プライバシーポリシー・
 * 運営者情報・お問い合わせ・安全への取り組み・アカウントの削除・ヘルプだけ（AppWebPage）。ログイン後の Web（ホーム・提案・メッセージ・マイページ・
 * 登録の手続き）は開かない。そこから有料会員の申し込み（Stripe）へ進めてしまい、ストアの決まり
 * （アプリからストアの課金以外の支払いへ導かない。リンク先から支払いに行き着くのも不可）に反するため。
 */
export async function openWebPage(webUrl: string, page: AppWebPage): Promise<void> {
  await WebBrowser.openBrowserAsync(webPageUrl(webUrl, page));
}

/** ヘルプを、その答えを開いた形で開く（「くわしく」。設計判断 256） */
export async function openHelpPage(webUrl: string, target?: HelpTarget): Promise<void> {
  await WebBrowser.openBrowserAsync(webUrlFor(webUrl, helpAppPath(target)));
}
