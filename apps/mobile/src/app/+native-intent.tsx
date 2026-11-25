import { appPathFromLink } from "@/lib/app-links";

/**
 * リンク（招待リンクやメールのリンク）でアプリが開いたときに、アプリの画面の場所に直す（設計判断 99）。
 * Expo Router が、外から来た URL ごとに呼ぶ
 */
export function redirectSystemPath({ path }: { path: string; initial: boolean }): string {
  return appPathFromLink(path);
}
