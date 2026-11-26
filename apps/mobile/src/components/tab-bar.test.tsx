import { fireEvent, render, screen } from "@testing-library/react-native";
import type { BottomTabBarProps } from "expo-router/tabs";
import { setTabState } from "@/lib/tab-state";
import { TabBar } from "./tab-bar";

function props(index = 0) {
  const emit = jest.fn(() => ({ defaultPrevented: false }));
  const navigateToTab = jest.fn();
  const routes = ["index", "discover", "proposals", "messages", "settings"].map((name) => ({
    key: `${name}-key`,
    name,
  }));
  const value = {
    state: { index, routes },
    descriptors: {},
    emitter: { emit },
    navigateToTab,
    insets: { top: 0, right: 0, bottom: 20, left: 0 },
  } as unknown as BottomTabBarProps;
  return { value, emit, navigateToTab };
}

describe("下のタブ（設計判断 117）", () => {
  // 描く前に、タブの状態を最初に戻す（前のテストの部品は、もう片付いている）
  beforeEach(() => setTabState({ visible: false, unread: 0 }));

  it("登録の手続きが済むまでは出さない", async () => {
    await render(<TabBar {...props().value} />);
    expect(screen.queryByRole("tab")).toBeNull();
  });

  it("5つのタブを出し、選んでいるタブに印を付ける。押すと、そのタブへ移る", async () => {
    setTabState({ visible: true });
    const { value, emit, navigateToTab } = props(0);
    await render(<TabBar {...value} />);

    expect(screen.getAllByRole("tab")).toHaveLength(5);
    expect(screen.getByRole("tab", { name: "ホーム" })).toBeSelected();
    expect(screen.getByRole("tab", { name: "さがす" })).not.toBeSelected();
    expect(screen.getByRole("tab", { name: "お相手" })).not.toBeSelected();

    await fireEvent.press(screen.getByRole("tab", { name: "お相手" }));
    expect(emit).toHaveBeenCalledWith(
      expect.objectContaining({ type: "tabPress", target: "proposals-key" }),
    );
    expect(navigateToTab).toHaveBeenCalledWith("proposals-key");

    // いま開いているタブを押しても、移らない
    navigateToTab.mockClear();
    await fireEvent.press(screen.getByRole("tab", { name: "ホーム" }));
    expect(navigateToTab).not.toHaveBeenCalled();
  });

  it("メッセージのタブに未読の数を出す", async () => {
    setTabState({ visible: true, unread: 3 });
    await render(<TabBar {...props().value} />);
    expect(screen.getByRole("tab", { name: "メッセージ（未読3件）" })).toBeTruthy();
    // 見た目の数字は、読み上げでは重ねない（タブの名前で読む）
    expect(screen.getByText("3", { includeHiddenElements: true })).toBeTruthy();
  });
});
