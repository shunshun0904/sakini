import { CHUNK_LENGTH, createChunkedStorage, type KeyValueStore } from "./secure-storage";

/** SecureStore の代わり（値の大きさの上限 2048 バイトも確かめる） */
function fakeStore() {
  const values = new Map<string, string>();
  const store: KeyValueStore = {
    async getItemAsync(key) {
      return values.get(key) ?? null;
    },
    async setItemAsync(key, value) {
      expect(key).toMatch(/^[\w.-]+$/);
      expect(new TextEncoder().encode(value).length).toBeLessThanOrEqual(2048);
      values.set(key, value);
    },
    async deleteItemAsync(key) {
      values.delete(key);
    },
  };
  return { store, values };
}

describe("createChunkedStorage", () => {
  it("2048 バイトを超えるセッションも、分けて保存して読み戻せる", async () => {
    const { store, values } = fakeStore();
    const storage = createChunkedStorage(store);
    const session = JSON.stringify({ access_token: "x".repeat(3000), user: { name: "ゆうた😊" } });
    await storage.setItem("sakini-auth", session);
    expect(values.get("sakini-auth.count")).toBe(String(Math.ceil(session.length / CHUNK_LENGTH)));
    expect(await storage.getItem("sakini-auth")).toBe(session);
  });

  it("日本語だけの値でも、1つの塊は 2048 バイトに収まる", async () => {
    const { store } = fakeStore();
    const storage = createChunkedStorage(store);
    const value = "あ".repeat(CHUNK_LENGTH * 2 + 10);
    await storage.setItem("key", value);
    expect(await storage.getItem("key")).toBe(value);
  });

  it("短い値で上書きしたら、余った塊を消す", async () => {
    const { store, values } = fakeStore();
    const storage = createChunkedStorage(store);
    await storage.setItem("key", "a".repeat(CHUNK_LENGTH * 3));
    await storage.setItem("key", "short");
    expect(await storage.getItem("key")).toBe("short");
    expect([...values.keys()].sort()).toEqual(["key.0", "key.count"]);
  });

  it("消すと、すべての塊がなくなる", async () => {
    const { store, values } = fakeStore();
    const storage = createChunkedStorage(store);
    await storage.setItem("key", "a".repeat(CHUNK_LENGTH * 2));
    await storage.removeItem("key");
    expect(values.size).toBe(0);
    expect(await storage.getItem("key")).toBeNull();
  });

  it("途中の塊が欠けていたら、壊れた値を返さない", async () => {
    const { store, values } = fakeStore();
    const storage = createChunkedStorage(store);
    await storage.setItem("key", "a".repeat(CHUNK_LENGTH * 2));
    values.delete("key.1");
    expect(await storage.getItem("key")).toBeNull();
  });

  it("保存していなければ null", async () => {
    const { store } = fakeStore();
    expect(await createChunkedStorage(store).getItem("key")).toBeNull();
  });
});
