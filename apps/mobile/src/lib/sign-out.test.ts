import { forgetPushToken } from "@/lib/push";
import { signOutHere, takeSignedOutNotice } from "./sign-out";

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
    await signOutHere(fakeSupabase(null, order), api);
    expect(order).toEqual(["forgetPushToken", "signOut"]);
    expect(takeSignedOutNotice()).toBe(true);
    // 読んだら外れる（ログインの画面を開き直すたびには出さない）
    expect(takeSignedOutNotice()).toBe(false);
  });

  it("ログアウトできなかったときは知らせない", async () => {
    await signOutHere(fakeSupabase({ message: "network" }, []), api);
    expect(takeSignedOutNotice()).toBe(false);
  });
});
