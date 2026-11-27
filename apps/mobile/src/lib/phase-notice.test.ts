import { PHASE_NOTICE_STORAGE_KEY } from "@sakini/shared";
import { createPhaseNoticeStore, loadServicePhase } from "./phase-notice";
import type { KeyValueStore } from "./secure-storage";
import type { AppSupabase } from "./supabase";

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

function rpcReturning(result: { data: unknown; error: unknown } | Error): AppSupabase {
  return {
    rpc: async (name: string) => {
      if (name !== "service_phase") throw new Error(`unexpected rpc: ${name}`);
      if (result instanceof Error) throw result;
      return result;
    },
  } as unknown as AppSupabase;
}

describe("事前登録・β版のお知らせを見たか（設計判断 140）", () => {
  it("見たときの段階を、端末の保存先に覚える", async () => {
    const store = memoryStore();
    const notices = createPhaseNoticeStore(store);
    expect(await notices.seen()).toBeNull();

    await notices.remember("prelaunch");
    expect(store.values.get(PHASE_NOTICE_STORAGE_KEY)).toBe("prelaunch");
    expect(await createPhaseNoticeStore(store).seen()).toBe("prelaunch");
  });

  it("保存先が使えなくても止めず、開いている間は覚えておく", async () => {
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
    const notices = createPhaseNoticeStore(broken);
    expect(await notices.seen()).toBeNull();
    await expect(notices.remember("beta")).resolves.toBeUndefined();
    expect(await notices.seen()).toBe("beta");
  });
});

describe("サービスの段階を読む", () => {
  it("公開の関数 service_phase から読む（知らない値は正式公開として扱う）", async () => {
    expect(await loadServicePhase(rpcReturning({ data: "beta", error: null }))).toBe("beta");
    expect(await loadServicePhase(rpcReturning({ data: "closed", error: null }))).toBe("live");
  });

  it("読めないときは null（印を出さない）", async () => {
    expect(
      await loadServicePhase(rpcReturning({ data: null, error: { message: "x" } })),
    ).toBeNull();
    expect(await loadServicePhase(rpcReturning(new Error("offline")))).toBeNull();
  });
});
