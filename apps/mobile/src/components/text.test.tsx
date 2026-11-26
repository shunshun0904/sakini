import { render, screen } from "@testing-library/react-native";
import { StyleSheet } from "react-native";
import { palettes } from "@/theme";
import { Text } from "./text";

const mockScheme = jest.fn<"light" | "dark" | null, []>(() => "light");
jest.mock("react-native/Libraries/Utilities/useColorScheme", () => ({
  __esModule: true,
  default: () => mockScheme(),
}));

function colorOf(testID: string): unknown {
  return StyleSheet.flatten(screen.getByTestId(testID).props.style)?.color;
}

describe("Text（設計判断 116）", () => {
  afterEach(() => mockScheme.mockReturnValue("light"));

  it("色を決めていない文字は、端末の明暗に合わせた文字の色になる（ダークモードで黒くならない）", async () => {
    mockScheme.mockReturnValue("dark");
    await render(<Text testID="plain">こんにちは</Text>);
    expect(colorOf("plain")).toBe(palettes.dark.ink);
  });

  it("決めた色が優先され、文字の中の文字は外の色を受け継ぐ", async () => {
    await render(
      <Text testID="outer" style={{ color: "#ffffff" }}>
        外
        <Text testID="inner" style={{ fontWeight: "700" }}>
          中
        </Text>
      </Text>,
    );
    expect(colorOf("outer")).toBe("#ffffff");
    // 中の文字には色を足さない（React Native が外の色を受け継がせる）
    expect(colorOf("inner")).toBeUndefined();
  });
});
