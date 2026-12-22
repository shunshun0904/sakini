/**
 * 写真の署名付きURLを、短い間だけ使い回す（設計判断 240）。
 * 開くたびに新しいURLを作ると、同じ写真でもブラウザやアプリのキャッシュが効かず、画面を行き来するたびに
 * 読み直しになる。作ってから数分は同じURLを返す。
 *
 * 期限は延ばさない（発行から10分で切れるのはそのまま。設計判断 236）。使い回すのは、呼ぶ側が RLS を
 * 通して「今も見える写真」と確かめたパスだけ（パスの一覧を、毎回 photos から読む）
 */

/** 署名付きURLの有効期間（秒） */
export const PHOTO_URL_SECONDS = 600;
/** 同じURLを使い回す長さ（秒）。渡した後も、6分以上は使える */
export const PHOTO_URL_REUSE_SECONDS = 240;
/** 覚えておく数の上限（超えたら、使い回せなくなったものから捨てる） */
const MAX_ENTRIES = 5000;

/** パスの一覧から、パス → URL を作る（Storage の createSignedUrls を包む） */
export type UrlSigner = (paths: string[]) => Promise<Map<string, string>>;

export function createSignedUrlCache(now: () => number = Date.now) {
  const entries = new Map<string, { url: string; reuseUntil: number }>();

  return async function sign(paths: readonly string[], signer: UrlSigner) {
    const at = now();
    const result = new Map<string, string>();
    const missing: string[] = [];
    for (const path of new Set(paths)) {
      const cached = entries.get(path);
      if (cached && cached.reuseUntil > at) result.set(path, cached.url);
      else missing.push(path);
    }
    if (missing.length === 0) return result;

    for (const [path, url] of await signer(missing)) {
      result.set(path, url);
      entries.set(path, { url, reuseUntil: at + PHOTO_URL_REUSE_SECONDS * 1000 });
    }
    if (entries.size > MAX_ENTRIES) {
      for (const [path, entry] of entries) if (entry.reuseUntil <= at) entries.delete(path);
      // 全部まだ使えるときも、増え続けないように捨てる（次に作り直すだけ）
      if (entries.size > MAX_ENTRIES) entries.clear();
    }
    return result;
  };
}
