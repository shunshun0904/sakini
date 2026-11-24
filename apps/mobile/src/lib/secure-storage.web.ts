/**
 * Web で動かしたとき（開発中に画面を確かめるためだけ。利用者向けの Web は Next.js の apps/web）。
 * ブラウザには SecureStore がないので、localStorage に置く。
 */
function storage(): Storage | null {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

export const authStorage = {
  async getItem(key: string): Promise<string | null> {
    return storage()?.getItem(key) ?? null;
  },
  async setItem(key: string, value: string): Promise<void> {
    storage()?.setItem(key, value);
  },
  async removeItem(key: string): Promise<void> {
    storage()?.removeItem(key);
  },
};
