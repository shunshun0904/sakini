import * as WebBrowser from "expo-web-browser";

/** Web の画面をアプリの中のブラウザで開く（アプリでまだ作っていない手続き用） */
export function webPageUrl(webUrl: string, path: string): string {
  return `${webUrl}${path.startsWith("/") ? path : `/${path}`}`;
}

export async function openWebPage(webUrl: string, path: string): Promise<void> {
  await WebBrowser.openBrowserAsync(webPageUrl(webUrl, path));
}
