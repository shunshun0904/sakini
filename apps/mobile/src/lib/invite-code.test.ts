import { createInviteCodeStore } from "./invite-code";
import type { KeyValueStore } from "./secure-storage";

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

describe("招待リンクのコード（設計判断 99）", () => {
  it("形の正しいコードだけを覚え、同意を送ったら消す", async () => {
    const store = memoryStore();
    const codes = createInviteCodeStore(store);
    expect(await codes.remember("??")).toBeNull();
    expect(await codes.read()).toBe("");

    const saved = await codes.remember(" ab12cd34 ");
    expect(saved).not.toBeNull();
    expect(await codes.read()).toBe(saved);

    await codes.forget();
    expect(await codes.read()).toBe("");
  });

  it("端末の保存先が使えなくても止めない（招待は任意）", async () => {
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
    const codes = createInviteCodeStore(broken);
    expect(await codes.remember("AB12CD34")).toBeNull();
    expect(await codes.read()).toBe("");
    await expect(codes.forget()).resolves.toBeUndefined();
  });
});
