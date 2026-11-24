import * as SecureStore from "expo-secure-store";
import { splitIntoChunks } from "./chunks";

/**
 * ログインの状態（Supabase のセッション）を、端末の安全な保存先に残す。
 * iOS はキーチェーン、Android は Keystore の鍵で暗号化して保存される。
 * SecureStore の1つの値は 2048 バイトまでなので、分けて保存する（{key}.count と {key}.0, {key}.1, ...）。
 */

export type KeyValueStore = {
  getItemAsync(key: string): Promise<string | null>;
  setItemAsync(key: string, value: string): Promise<void>;
  deleteItemAsync(key: string): Promise<void>;
};

/** 1文字は UTF-8 で最大3バイト（サロゲートペアは2文字で4バイト）なので、600文字なら 1800 バイトに収まる */
export const CHUNK_LENGTH = 600;

export function createChunkedStorage(store: KeyValueStore) {
  const countKey = (key: string) => `${key}.count`;
  const chunkKey = (key: string, index: number) => `${key}.${index}`;

  async function readCount(key: string): Promise<number> {
    const raw = await store.getItemAsync(countKey(key));
    if (raw === null) return 0;
    const count = Number.parseInt(raw, 10);
    return Number.isInteger(count) && count > 0 ? count : 0;
  }

  return {
    async getItem(key: string): Promise<string | null> {
      const count = await readCount(key);
      if (count === 0) return null;
      const parts: string[] = [];
      for (let index = 0; index < count; index += 1) {
        const part = await store.getItemAsync(chunkKey(key, index));
        // 途中が欠けていたら、ログインしていないものとして扱う（壊れた値を使わない）
        if (part === null) return null;
        parts.push(part);
      }
      return parts.join("");
    },

    async setItem(key: string, value: string): Promise<void> {
      const previous = await readCount(key);
      const chunks = splitIntoChunks(value, CHUNK_LENGTH);
      for (const [index, chunk] of chunks.entries()) {
        await store.setItemAsync(chunkKey(key, index), chunk);
      }
      await store.setItemAsync(countKey(key), String(chunks.length));
      // 前の値の方が長かったら、余った塊を消す
      for (let index = chunks.length; index < previous; index += 1) {
        await store.deleteItemAsync(chunkKey(key, index));
      }
    },

    async removeItem(key: string): Promise<void> {
      const count = await readCount(key);
      await store.deleteItemAsync(countKey(key));
      for (let index = 0; index < count; index += 1) {
        await store.deleteItemAsync(chunkKey(key, index));
      }
    },
  };
}

export const authStorage = createChunkedStorage(SecureStore);
