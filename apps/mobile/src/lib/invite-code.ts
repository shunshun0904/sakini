import { normalizeReferralCode } from "@sakini/shared";
import * as SecureStore from "expo-secure-store";
import type { KeyValueStore } from "./secure-storage";

/**
 * 招待リンク（/invite/<コード>）でアプリを開いたときのコード（設計判断 99）。
 * 登録の同意の画面で使い、同意を送れたら消す（Web は Cookie に覚えるのと同じ）。
 * 招待は任意なので、端末の保存先が使えなくても登録は止めない
 */
const KEY = "sakini.invite-code";

export function createInviteCodeStore(store: KeyValueStore) {
  return {
    /** 形が正しいコードだけを覚える。覚えたコード（なければ null）を返す */
    async remember(raw: string): Promise<string | null> {
      const code = normalizeReferralCode(raw);
      if (!code) return null;
      try {
        await store.setItemAsync(KEY, code);
        return code;
      } catch {
        return null;
      }
    },
    async read(): Promise<string> {
      try {
        return normalizeReferralCode(await store.getItemAsync(KEY)) ?? "";
      } catch {
        return "";
      }
    },
    async forget(): Promise<void> {
      try {
        await store.deleteItemAsync(KEY);
      } catch {
        // 消せなくても、次の同意で使われるだけ（コードの形は送る前に確かめる）
      }
    },
  };
}

export const inviteCodes = createInviteCodeStore(SecureStore);
