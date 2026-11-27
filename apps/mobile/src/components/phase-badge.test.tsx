import { fireEvent, render, screen, waitFor } from "@testing-library/react-native";
import { createPhaseNoticeStore } from "@/lib/phase-notice";
import type { KeyValueStore } from "@/lib/secure-storage";
import { PhaseFrame, PhaseNotice, PhaseRibbon } from "./phase-badge";
import { Text } from "./text";

// 安全な領域の大きさは、ライブラリが用意したテスト用の値にする
jest.mock(
  "react-native-safe-area-context",
  () => jest.requireActual("react-native-safe-area-context/jest/mock").default,
);

function memoryStore(initial: string | null = null): KeyValueStore & { reads: number } {
  const values = new Map<string, string>();
  if (initial) values.set("sakini.phase-notice", initial);
  const store = {
    reads: 0,
    getItemAsync: async (key: string) => {
      store.reads += 1;
      return values.get(key) ?? null;
    },
    setItemAsync: async (key: string, value: string) => {
      values.set(key, value);
    },
    deleteItemAsync: async (key: string) => {
      values.delete(key);
    },
  };
  return store;
}

describe("右上の段階の帯（設計判断 140）", () => {
  it("事前登録は「事前登録」、β版は「β版」を出し、押す操作のじゃまをしない", async () => {
    const view = await render(<PhaseRibbon phase="prelaunch" />);
    const ribbon = screen.getByTestId("phase-ribbon", { includeHiddenElements: true });
    expect(ribbon.props.pointerEvents).toBe("none");
    expect(screen.getByText("事前登録", { includeHiddenElements: true })).toBeTruthy();

    await view.rerender(<PhaseRibbon phase="beta" />);
    expect(screen.getByText("β版", { includeHiddenElements: true })).toBeTruthy();
  });

  it("正式公開の後と、段階を読めないときは出さない", async () => {
    const view = await render(<PhaseRibbon phase="live" />);
    expect(screen.queryByTestId("phase-ribbon", { includeHiddenElements: true })).toBeNull();
    await view.rerender(<PhaseRibbon phase={null} />);
    expect(screen.queryByTestId("phase-ribbon", { includeHiddenElements: true })).toBeNull();
  });
});

describe("最初に1回だけのお知らせ（設計判断 140）", () => {
  it("まだ見ていなければ出し、「わかりました」で閉じて、見たことを覚える", async () => {
    const store = createPhaseNoticeStore(memoryStore());
    await render(<PhaseNotice phase="prelaunch" store={store} />);
    expect(await screen.findByText("いまは事前登録の期間です")).toBeTruthy();
    expect(screen.getByText("β版の公開から、あなたのAIがお相手と話し始めます。")).toBeTruthy();

    await fireEvent.press(screen.getByRole("button", { name: "わかりました" }));
    expect(screen.queryByText("いまは事前登録の期間です")).toBeNull();
    expect(await store.seen()).toBe("prelaunch");
  });

  it("同じ段階で見ていれば出さず、段階が変わったら、もう一度出す", async () => {
    const backing = memoryStore("prelaunch");
    const store = createPhaseNoticeStore(backing);
    const view = await render(<PhaseNotice phase="prelaunch" store={store} />);
    await waitFor(() => expect(backing.reads).toBe(1));
    expect(screen.queryByText("いまは事前登録の期間です")).toBeNull();

    await view.rerender(<PhaseNotice phase="beta" store={store} />);
    expect(await screen.findByText("Sakini はβ版です")).toBeTruthy();
    expect(screen.getByText("画面や機能が変わることがあります。")).toBeTruthy();
  });

  it("正式公開の後は出さない", async () => {
    const backing = memoryStore();
    await render(<PhaseNotice phase="live" store={createPhaseNoticeStore(backing)} />);
    expect(screen.queryByRole("button", { name: "わかりました" })).toBeNull();
  });

  it("画面の中身はそのまま出し、上に帯を重ねる", async () => {
    await render(
      <PhaseFrame phase="beta">
        <Text>ホームの中身</Text>
      </PhaseFrame>,
    );
    expect(screen.getByText("ホームの中身")).toBeTruthy();
    expect(screen.getByTestId("phase-ribbon", { includeHiddenElements: true })).toBeTruthy();
  });
});
