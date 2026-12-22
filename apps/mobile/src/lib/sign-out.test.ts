import { forgetPushToken } from "@/lib/push";
import {
  signOutEverywhere,
  signOutHere,
  signOutToPreviousLogin,
  takeSignedOutNotice,
} from "./sign-out";

jest.mock("@/lib/push", () => ({ forgetPushToken: jest.fn(async () => undefined) }));

const api = { unregisterPushToken: jest.fn() };

function fakeSupabase(error: { message: string } | null, order: string[]) {
  return {
    auth: {
      signOut: jest.fn(async () => {
        order.push("signOut");
        return { error };
      }),
    },
  } as unknown as Parameters<typeof signOutHere>[0];
}

beforeEach(() => {
  jest.clearAllMocks();
  takeSignedOutNotice(); // 前のテストの印を外す
});

describe("signOutHere（設計判断 102・160）", () => {
  it("プッシュ通知の宛先を消してからログアウトし、ログインの画面で1回だけ知らせる", async () => {
    const order: string[] = [];
    jest.mocked(forgetPushToken).mockImplementation(async () => {
      order.push("forgetPushToken");
    });
    const supabase = fakeSupabase(null, order);
    expect(await signOutHere(supabase, api)).toBe(true);
    // ほかの端末のログインは残す（すべての端末は signOutEverywhere。設計判断 238）
    expect(supabase.auth.signOut).toHaveBeenCalledWith({ scope: "local" });
    expect(order).toEqual(["forgetPushToken", "signOut"]);
    expect(takeSignedOutNotice()).toBe(true);
    // 読んだら外れる（ログインの画面を開き直すたびには出さない）
    expect(takeSignedOutNotice()).toBe(false);
  });

  it("ログアウトできなかったときは知らせない", async () => {
    expect(await signOutHere(fakeSupabase({ message: "network" }, []), api)).toBe(false);
    expect(takeSignedOutNotice()).toBe(false);
  });
});

describe("signOutEverywhere（設計判断 238）", () => {
  function fake(rpcError: { message: string } | null) {
    const signOut = jest.fn(async () => ({ error: null }));
    const rpc = jest.fn(async () => ({ error: rpcError }));
    const supabase = { auth: { signOut }, rpc } as unknown as Parameters<
      typeof signOutEverywhere
    >[0];
    return { supabase, signOut, rpc };
  }

  it("すべての端末を切ってから、この端末のログインの状態を消す", async () => {
    const { supabase, signOut, rpc } = fake(null);
    expect(await signOutEverywhere(supabase)).toBe(true);
    expect(rpc).toHaveBeenCalledWith("sign_out_all_devices");
    expect(signOut).toHaveBeenCalledWith({ scope: "local" });
    expect(takeSignedOutNotice()).toBe(true);
  });

  it("ほかの端末を切れなければ、この端末もログアウトしない", async () => {
    const { supabase, signOut } = fake({ message: "network" });
    expect(await signOutEverywhere(supabase)).toBe(false);
    expect(signOut).not.toHaveBeenCalled();
    expect(takeSignedOutNotice()).toBe(false);
  });
});

describe("signOutToPreviousLogin（設計判断 216）", () => {
  it("ログアウトできたら、前回のログインを前の方法に戻す", async () => {
    const order: string[] = [];
    const store = {
      switchBack: jest.fn(async () => {
        order.push("switchBack");
      }),
    };
    await signOutToPreviousLogin(fakeSupabase(null, order), api, store);
    expect(order).toEqual(["signOut", "switchBack"]);
    expect(takeSignedOutNotice()).toBe(true);
  });

  it("ログアウトできなかったときは戻さない（同意の画面に注意を残す）", async () => {
    const store = { switchBack: jest.fn(async () => undefined) };
    await signOutToPreviousLogin(fakeSupabase({ message: "network" }, []), api, store);
    expect(store.switchBack).not.toHaveBeenCalled();
  });
});
