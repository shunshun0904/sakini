import { act, fireEvent, render, screen } from "@testing-library/react-native";
import { LAST_LOGIN_TEXT } from "@sakini/shared";
import { createLastLoginStore, useLastLogin, type LastLoginStore } from "@/lib/last-login";
import type { KeyValueStore } from "@/lib/secure-storage";
import { LastLoginMark, OtherAccountNotice } from "./last-login";
import { Text } from "./text";

function memoryStore(): KeyValueStore {
  const values = new Map<string, string>();
  return {
    getItemAsync: async (key) => values.get(key) ?? null,
    setItemAsync: async (key, value) => {
      values.set(key, value);
    },
    deleteItemAsync: async (key) => {
      values.delete(key);
    },
  };
}

describe("LastLoginMark（設計判断 216）", () => {
  it("前回の方法の欄・ボタンの上にだけ「前回のログイン」の札を付ける", async () => {
    // RNTL 14 では render と fireEvent が非同期（await する）
    const view = await render(
      <LastLoginMark marked>
        <Text>LINEでログイン</Text>
      </LastLoginMark>,
    );
    expect(screen.getByText(LAST_LOGIN_TEXT.badge)).toBeTruthy();
    expect(screen.getByText("LINEでログイン")).toBeTruthy();

    await view.rerender(
      <LastLoginMark marked={false}>
        <Text>LINEでログイン</Text>
      </LastLoginMark>,
    );
    expect(screen.queryByText(LAST_LOGIN_TEXT.badge)).toBeNull();
    expect(screen.getByText("LINEでログイン")).toBeTruthy();
  });
});

describe("OtherAccountNotice（設計判断 216）", () => {
  it("前回の方法を知らせ、ボタンでログアウトして前の方法に戻す", async () => {
    const onSwitchBack = jest.fn(async () => undefined);
    await render(<OtherAccountNotice previous="line" onSwitchBack={onSwitchBack} />);
    expect(screen.getByText(LAST_LOGIN_TEXT.otherAccount("line"))).toBeTruthy();
    await fireEvent.press(screen.getByRole("button", { name: LAST_LOGIN_TEXT.switchBack("line") }));
    expect(onSwitchBack).toHaveBeenCalledTimes(1);
  });

  it("ログアウトできなくても止めず、もう一度押せる", async () => {
    const onSwitchBack = jest.fn(async () => {
      throw new Error("offline");
    });
    await render(<OtherAccountNotice previous="apple" onSwitchBack={onSwitchBack} />);
    const button = () => screen.getByRole("button", { name: LAST_LOGIN_TEXT.switchBack("apple") });
    await fireEvent.press(button());
    await fireEvent.press(button());
    expect(onSwitchBack).toHaveBeenCalledTimes(2);
    expect(screen.getByText(LAST_LOGIN_TEXT.otherAccount("apple"))).toBeTruthy();
  });
});

function LastMethod({ store }: { store: LastLoginStore }) {
  const state = useLastLogin(store);
  return <Text>{state ? `${state.last}:${state.previous ?? "-"}` : "なし"}</Text>;
}

describe("useLastLogin（設計判断 216）", () => {
  it("端末から読んだ内容を出し、記録が後から届いても描き直す", async () => {
    const storage = memoryStore();
    await createLastLoginStore(storage).record("line");

    const store = createLastLoginStore(storage);
    await render(<LastMethod store={store} />);
    expect(await screen.findByText("line:-")).toBeTruthy();

    // ログインの直後は、画面が先に切り替わり、記録が後から届くことがある
    await act(async () => {
      await store.record("email");
    });
    expect(screen.getByText("email:line")).toBeTruthy();

    await act(async () => {
      await store.forget();
    });
    expect(screen.getByText("なし")).toBeTruthy();
  });
});
