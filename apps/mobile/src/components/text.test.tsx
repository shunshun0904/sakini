import { render, screen } from "@testing-library/react-native";
import { StyleSheet } from "react-native";
import { fontFamily } from "@/fonts";
import { palettes } from "@/theme";
import { OnPhoto, Text } from "./text";

const mockScheme = jest.fn<"light" | "dark" | null, []>(() => "light");
jest.mock("react-native/Libraries/Utilities/useColorScheme", () => ({
  __esModule: true,
  default: () => mockScheme(),
}));

function colorOf(testID: string): unknown {
  return StyleSheet.flatten(screen.getByTestId(testID).props.style)?.color;
}

function fontOf(testID: string): { family: unknown; weight: unknown } {
  const style = StyleSheet.flatten(screen.getByTestId(testID).props.style);
  return { family: style?.fontFamily, weight: style?.fontWeight };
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

describe("Text の書体（設計判断 155）", () => {
  it("太さを決めていない文字は Regular、太字（500 以上・bold）は細めの Medium で描く", async () => {
    await render(
      <>
        <Text testID="plain">本文</Text>
        <Text testID="bold" style={{ fontWeight: "bold" }}>
          太字
        </Text>
        <Text testID="heavy" style={{ fontWeight: "800" }}>
          見出し
        </Text>
        <Text testID="light" style={{ fontWeight: "300" }}>
          細字
        </Text>
      </>,
    );
    expect(fontOf("plain")).toEqual({ family: fontFamily.regular, weight: "normal" });
    // 書体のファイルが太さごとに分かれているので、端末が太字を重ねないよう fontWeight は normal に戻す
    expect(fontOf("bold")).toEqual({ family: fontFamily.medium, weight: "normal" });
    expect(fontOf("heavy")).toEqual({ family: fontFamily.medium, weight: "normal" });
    expect(fontOf("light")).toEqual({ family: fontFamily.regular, weight: "normal" });
  });

  it("書体を決めた文字はそのまま。文字の中の文字は、太さを決めたときだけ選び直す", async () => {
    await render(
      <Text testID="outer" style={{ fontWeight: "700" }}>
        外<Text testID="inherit">受け継ぐ</Text>
        <Text testID="thin" style={{ fontWeight: "400" }}>
          細く
        </Text>
        <Text testID="display" style={{ fontFamily: fontFamily.display }}>
          Sakini
        </Text>
      </Text>,
    );
    expect(fontOf("outer").family).toBe(fontFamily.medium);
    // 太さを決めていない中の文字は、外の書体を受け継ぐ（書体を足さない）
    expect(fontOf("inherit").family).toBeUndefined();
    expect(fontOf("thin").family).toBe(fontFamily.regular);
    expect(fontOf("display").family).toBe(fontFamily.display);
  });
});

describe("写真の上の文字のふち（設計判断 162）", () => {
  afterEach(() => mockScheme.mockReturnValue("light"));

  function haloOf(testID: string): { color: unknown; radius: unknown } {
    const style = StyleSheet.flatten(screen.getByTestId(testID).props.style);
    return { color: style?.textShadowColor, radius: style?.textShadowRadius };
  }

  it("写真の上では、外の文字に地の色のふちを付ける（中の文字は外のふちを受け継ぐ）", async () => {
    await render(
      <OnPhoto.Provider value={true}>
        <Text testID="outer">
          外<Text testID="inner">中</Text>
        </Text>
      </OnPhoto.Provider>,
    );
    expect(haloOf("outer")).toEqual({ color: palettes.light.canvas, radius: 6 });
    expect(haloOf("inner")).toEqual({ color: undefined, radius: undefined });
  });

  it("ダークモードでは暗い地の色のふちになり、写真の外の文字には付けない", async () => {
    mockScheme.mockReturnValue("dark");
    await render(
      <>
        <OnPhoto.Provider value={true}>
          <Text testID="photo">写真の上</Text>
        </OnPhoto.Provider>
        <Text testID="plain">ふつう</Text>
      </>,
    );
    expect(haloOf("photo")).toEqual({ color: palettes.dark.canvas, radius: 6 });
    expect(haloOf("plain")).toEqual({ color: undefined, radius: undefined });
  });
});
