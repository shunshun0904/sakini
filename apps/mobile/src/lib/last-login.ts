import {
  LAST_LOGIN_MAX_AGE_SECONDS,
  parseLastLogin,
  recordLogin,
  serializeLastLogin,
  settleLastLogin,
  switchBackLastLogin,
  type LastLogin,
  type LoginMethod,
} from "@sakini/shared";
import * as SecureStore from "expo-secure-store";
import { useEffect, useSyncExternalStore } from "react";
import { z } from "zod";
import type { KeyValueStore } from "./secure-storage";

/**
 * 前回のログインの方法を、この端末の安全な保存先に覚える（Web はブラウザの Cookie。設計判断 216）。
 * - 覚えるのは方法の名前だけ（メールアドレスなどは覚えない）。サーバーには送らない
 * - Web の Cookie と同じく1年だけ使う（しまった時刻も覚え、ログインのたびに延ばす）
 * - 保存先が使えない端末でも画面は止めず、アプリを開いている間だけ覚える
 * - ログインした直後は、画面の切り替え（onAuthStateChange）が記録より先に進むことがある。同意の画面などは
 *   useLastLogin で記録の変化を受け取り、記録が届いたときに注意を出す
 */
export const LAST_LOGIN_STORAGE_KEY = "sakini.last-login";

/** 端末にしまう形（Web の Cookie と同じ値と、しまった時刻） */
const storedSchema = z.object({ value: z.string(), savedAt: z.number() });

export function encodeLastLogin(state: LastLogin, savedAt: number): string {
  return JSON.stringify({ value: serializeLastLogin(state), savedAt });
}

/** しまった値を読む。形が違う・1年より前のものは null（何も出さない） */
export function decodeLastLogin(raw: string | null, now: number): LastLogin | null {
  if (!raw) return null;
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    return null;
  }
  const stored = storedSchema.safeParse(json);
  if (!stored.success) return null;
  if (now - stored.data.savedAt > LAST_LOGIN_MAX_AGE_SECONDS * 1000) return null;
  return parseLastLogin(stored.data.value);
}

export function createLastLoginStore(store: KeyValueStore, now: () => number = Date.now) {
  let current: LastLogin | null = null;
  let loaded = false;
  let loading: Promise<void> | null = null;
  // 書き込みは順に行い、いつも最後の状態を残す（続けて変わっても、古い値で上書きしない）
  let writing: Promise<void> = Promise.resolve();
  const listeners = new Set<() => void>();

  function publish(next: LastLogin | null) {
    current = next;
    loaded = true;
    for (const listener of listeners) listener();
  }

  function save(): Promise<void> {
    writing = writing.then(async () => {
      try {
        if (current)
          await store.setItemAsync(LAST_LOGIN_STORAGE_KEY, encodeLastLogin(current, now()));
        else await store.deleteItemAsync(LAST_LOGIN_STORAGE_KEY);
      } catch {
        // 保存できなければ、アプリを開いている間だけ覚える
      }
    });
    return writing;
  }

  /** 端末から1回だけ読む（読み終わる前に忘れたときは、忘れたほうを使う） */
  function load(): Promise<void> {
    loading ??= (async () => {
      let stored: LastLogin | null = null;
      try {
        stored = decodeLastLogin(await store.getItemAsync(LAST_LOGIN_STORAGE_KEY), now());
      } catch {
        stored = null;
      }
      if (!loaded) publish(stored);
    })();
    return loading;
  }

  async function update(change: (state: LastLogin | null) => LastLogin | null): Promise<void> {
    await load();
    const next = change(current);
    if (next === current) return;
    publish(next);
    await save();
  }

  return {
    load,
    /** いま覚えている前回のログイン（端末から読むまでは null） */
    peek: (): LastLogin | null => current,
    /** 覚えている内容が変わったら知らせる。戻り値で知らせをやめる */
    subscribe(listener: () => void): () => void {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    /** ログインできたときに覚え直す（同じ方法でも、1年の期限を延ばすためにしまい直す） */
    async record(method: LoginMethod): Promise<void> {
      await load();
      const next = recordLogin(current, method);
      if (next !== current) publish(next);
      await save();
    },
    /** 登録の同意が済んだら、前の方法を忘れる */
    settle: () => update(settleLastLogin),
    /** 注意から「ログアウトして◯◯でログインし直す」を選んだら、前の方法を前回のログインに戻す */
    switchBack: () => update(switchBackLastLogin),
    /** 退会したら、この端末から消す */
    async forget(): Promise<void> {
      publish(null);
      await save();
    },
  };
}

export type LastLoginStore = ReturnType<typeof createLastLoginStore>;

export const lastLogins = createLastLoginStore(SecureStore);

/** 前回のログイン（端末から読むまでは null）。記録・忘れたときは描き直す */
export function useLastLogin(store: LastLoginStore = lastLogins): LastLogin | null {
  const state = useSyncExternalStore(store.subscribe, store.peek);
  useEffect(() => {
    void store.load();
  }, [store]);
  return state;
}
