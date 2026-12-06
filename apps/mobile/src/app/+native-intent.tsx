import { appPathFromLink, isOAuthCallbackLink } from "@/lib/app-links";

/**
 * リンク（招待リンクやメールのリンク）でアプリが開いたときに、アプリの画面の場所に直す（設計判断 99）。
 * Expo Router が、外から来た URL ごとに呼ぶ。
 * Google でのログインから戻るリンク（sakini://auth/callback）は、ログインの処理が受け取るので、画面を移さない（null。設計判断 210）
 */
export function redirectSystemPath({ path }: { path: string; initial: boolean }): string | null {
  if (isOAuthCallbackLink(path)) return null;
  return appPathFromLink(path);
}
