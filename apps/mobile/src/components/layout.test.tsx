import { fireEvent, render, screen } from "@testing-library/react-native";
import { StyleSheet, type ViewStyle } from "react-native";
import { SCREEN_MAX_WIDTH, useSideInset } from "@/theme";
import { ChoiceGrid, longestPhraseLength } from "./choice-grid";
import { Text } from "./text";
import { Screen } from "./ui";

// 画面の大きさと、端末の文字の大きさの設定（テストごとに替える）
const mockWindow = { width: 390, height: 844, scale: 3, fontScale: 1 };
jest.mock("react-native/Libraries/Utilities/useWindowDimensions", () => ({
  __esModule: true,
  default: () => mockWindow,
}));

// 安全な領域の大きさは、ライブラリが用意したテスト用の値にする
jest.mock(
  "react-native-safe-area-context",
  () => jest.requireActual("react-native-safe-area-context/jest/mock").default,
);

function styleOf(element: { props: { style?: unknown } } | null): ViewStyle {
  return (StyleSheet.flatten(element?.props.style as ViewStyle) ?? {}) as ViewStyle;
}

function Inset() {
  return <Text testID="inset">{String(useSideInset())}</Text>;
}

beforeEach(() => {
  Object.assign(mockWindow, { width: 390, height: 844, fontScale: 1 });
});

describe("大きい画面では、中身をスマホの幅で中央に置く（設計判断 187）", () => {
  it("画面の中身は、幅の上限を付けて中央に置く（スマホの幅では効かない）", async () => {
    await render(
      <Screen>
        <Text testID="child">中身</Text>
      </Screen>,
    );
    // スクロールを、中身から上へたどって探し、中身の入れ物の形を見る
    let node = screen.getByTestId("child").parent;
    while (node && node.props.contentContainerStyle === undefined) node = node.parent;
    expect(StyleSheet.flatten(node?.props.contentContainerStyle as ViewStyle)).toMatchObject({
      width: "100%",
      maxWidth: SCREEN_MAX_WIDTH,
      alignSelf: "center",
    });
    expect(SCREEN_MAX_WIDTH).toBeGreaterThanOrEqual(440);
  });

  it("画面が上限より広いときだけ、左右の余りを返す", async () => {
    mockWindow.width = 1024;
    const { rerender } = await render(<Inset />);
    expect(screen.getByTestId("inset").props.children).toBe(String((1024 - SCREEN_MAX_WIDTH) / 2));
    mockWindow.width = 390;
    await rerender(<Inset />);
    expect(screen.getByTestId("inset").props.children).toBe("0");
  });
});

describe("2列の選択肢は、いちばん長いまとまりが入らない幅なら1列にする（設計判断 186・187）", () => {
  const labels = ["スポーツ観戦", "グルメ・カフェ", "旅行"];

  async function renderGrid(width: number) {
    await render(
      <ChoiceGrid testID="grid" labels={labels}>
        {labels.map((label) => (
          <Text key={label} testID={label}>
            {label}
          </Text>
        ))}
      </ChoiceGrid>,
    );
    await fireEvent(screen.getByTestId("grid"), "layout", {
      nativeEvent: { layout: { x: 0, y: 0, width, height: 200 } },
    });
    return styleOf(screen.getByTestId("旅行").parent).width;
  }

  it("いちばん長いまとまりの文字数を数える（「グルメ・」「カフェ」は分かれる）", () => {
    expect(longestPhraseLength(labels)).toBe(6);
    expect(longestPhraseLength(["神奈川県", "東京都"])).toBe(4);
  });

  it("1マスに「スポーツ観戦」が入る幅なら2列、入らなければ1列", async () => {
    // 1マスの文字の幅：幅の半分から、チェックの箱と間（44）を引く。6文字×15 = 90 が要る
    expect(await renderGrid(300)).toBe("50%");
    expect(await renderGrid(260)).toBe("100%");
  });

  it("端末で文字を大きくしていると、同じ幅でも1列にする", async () => {
    mockWindow.fontScale = 1.3;
    expect(await renderGrid(300)).toBe("100%");
  });
});
