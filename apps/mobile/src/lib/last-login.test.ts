import { LAST_LOGIN_MAX_AGE_SECONDS } from "@sakini/shared";
import {
  LAST_LOGIN_STORAGE_KEY,
  createLastLoginStore,
  decodeLastLogin,
  encodeLastLogin,
} from "./last-login";
import type { KeyValueStore } from "./secure-storage";

const YEAR_MS = LAST_LOGIN_MAX_AGE_SECONDS * 1000;
const NOW = Date.UTC(2026, 11, 6, 3, 0, 0);

function memoryStore(): KeyValueStore & { values: Map<string, string> } {
  const values = new Map<string, string>();
  return {
    values,
    getItemAsync: async (key) => values.get(key) ?? null,
    setItemAsync: async (key, value) => {
      values.set(key, value);
    },
    deleteItemAsync: async (key) => {
      values.delete(key);
    },
  };
}

function storedValue(store: { values: Map<string, string> }) {
  const raw = store.values.get(LAST_LOGIN_STORAGE_KEY);
  return raw === undefined ? undefined : (JSON.parse(raw) as { value: string; savedAt: number });
}

describe("端末にしまう形（設計判断 216）", () => {
  it("Web の Cookie と同じ値と、しまった時刻を残す", () => {
    const raw = encodeLastLogin({ last: "email", previous: "line" }, NOW);
    expect(JSON.parse(raw)).toEqual({ value: "email.line", savedAt: NOW });
    expect(decodeLastLogin(raw, NOW)).toEqual({ last: "email", previous: "line" });
  });

  it("1年を過ぎたもの・形の違うものは使わない（何も出さない）", () => {
    const raw = encodeLastLogin({ last: "line", previous: null }, NOW);
    expect(decodeLastLogin(raw, NOW + YEAR_MS)).toEqual({ last: "line", previous: null });
    expect(decodeLastLogin(raw, NOW + YEAR_MS + 1)).toBeNull();
    expect(decodeLastLogin(null, NOW)).toBeNull();
    expect(decodeLastLogin("line", NOW)).toBeNull();
    expect(decodeLastLogin("{", NOW)).toBeNull();
    expect(decodeLastLogin(JSON.stringify({ value: "line" }), NOW)).toBeNull();
    expect(decodeLastLogin(JSON.stringify({ value: "line", savedAt: "x" }), NOW)).toBeNull();
    expect(decodeLastLogin(JSON.stringify({ value: "mixi", savedAt: NOW }), NOW)).toBeNull();
  });
});

describe("前回のログインを覚える（設計判断 216）", () => {
  it("ログインした方法を覚え、別のアプリの起動でも読める", async () => {
    const store = memoryStore();
    const logins = createLastLoginStore(store, () => NOW);
    await logins.load();
    expect(logins.peek()).toBeNull();

    await logins.record("line");
    expect(logins.peek()).toEqual({ last: "line", previous: null });
    expect(storedValue(store)).toEqual({ value: "line", savedAt: NOW });

    const reopened = createLastLoginStore(store, () => NOW + 1000);
    expect(reopened.peek()).toBeNull();
    await reopened.load();
    expect(reopened.peek()).toEqual({ last: "line", previous: null });
  });

  it("同じ方法でログインし直すと、1年の期限を延ばす", async () => {
    const store = memoryStore();
    let now = NOW;
    const logins = createLastLoginStore(store, () => now);
    await logins.record("email");
    const before = logins.peek();

    now = NOW + 30 * 24 * 60 * 60 * 1000;
    await logins.record("email");
    expect(logins.peek()).toBe(before);
    expect(storedValue(store)).toEqual({ value: "email", savedAt: now });
  });

  it("違う方法なら前の方法を残し、同意で忘れる。注意から戻すと前の方法にする", async () => {
    const store = memoryStore();
    const logins = createLastLoginStore(store, () => NOW);
    await logins.record("line");
    await logins.record("email");
    expect(logins.peek()).toEqual({ last: "email", previous: "line" });
    expect(storedValue(store)?.value).toBe("email.line");

    await logins.switchBack();
    expect(logins.peek()).toEqual({ last: "line", previous: null });
    expect(storedValue(store)?.value).toBe("line");

    await logins.record("google");
    await logins.settle();
    expect(logins.peek()).toEqual({ last: "google", previous: null });
    expect(storedValue(store)?.value).toBe("google");
  });

  it("前の方法がないときの同意・戻すでは、しまい直さない", async () => {
    const store = memoryStore();
    const logins = createLastLoginStore(store, () => NOW);
    await logins.record("x");
    const setItem = jest.spyOn(store, "setItemAsync");
    await logins.settle();
    await logins.switchBack();
    expect(setItem).not.toHaveBeenCalled();
    expect(logins.peek()).toEqual({ last: "x", previous: null });
  });

  it("退会したら、この端末から消す", async () => {
    const store = memoryStore();
    const logins = createLastLoginStore(store, () => NOW);
    await logins.record("facebook");
    await logins.forget();
    expect(logins.peek()).toBeNull();
    expect(store.values.has(LAST_LOGIN_STORAGE_KEY)).toBe(false);
  });

  it("端末から読み終わる前に忘れたら、忘れたほうを使う", async () => {
    const store = memoryStore();
    store.values.set(
      LAST_LOGIN_STORAGE_KEY,
      encodeLastLogin({ last: "line", previous: null }, NOW),
    );
    const logins = createLastLoginStore(store, () => NOW);
    const loading = logins.load();
    await logins.forget();
    await loading;
    expect(logins.peek()).toBeNull();
  });

  it("続けて変えても、最後の状態をしまう", async () => {
    const store = memoryStore();
    const logins = createLastLoginStore(store, () => NOW);
    await logins.record("line");
    await Promise.all([logins.record("email"), logins.settle()]);
    expect(logins.peek()).toEqual({ last: "email", previous: null });
    expect(storedValue(store)?.value).toBe("email");
  });

  it("変わったら知らせる（画面が描き直す）。やめたら知らせない", async () => {
    const logins = createLastLoginStore(memoryStore(), () => NOW);
    const listener = jest.fn();
    const stop = logins.subscribe(listener);
    await logins.record("apple");
    expect(listener).toHaveBeenCalled();

    listener.mockClear();
    stop();
    await logins.record("line");
    expect(listener).not.toHaveBeenCalled();
  });

  it("保存先が使えなくても止めず、アプリを開いている間は覚えておく", async () => {
    const broken: KeyValueStore = {
      getItemAsync: async () => {
        throw new Error("keystore");
      },
      setItemAsync: async () => {
        throw new Error("keystore");
      },
      deleteItemAsync: async () => {
        throw new Error("keystore");
      },
    };
    const logins = createLastLoginStore(broken, () => NOW);
    await expect(logins.load()).resolves.toBeUndefined();
    await expect(logins.record("line")).resolves.toBeUndefined();
    expect(logins.peek()).toEqual({ last: "line", previous: null });
    await expect(logins.forget()).resolves.toBeUndefined();
    expect(logins.peek()).toBeNull();
  });
});
