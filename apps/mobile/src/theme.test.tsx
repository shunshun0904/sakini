import { renderHook } from "@testing-library/react-native";
import { makeStyles, palettes, useColors, type Palette } from "@/theme";

const mockScheme = jest.fn<"light" | "dark" | null, []>(() => "light");
jest.mock("react-native/Libraries/Utilities/useColorScheme", () => ({
  __esModule: true,
  default: () => mockScheme(),
}));

/** WCAG の相対輝度 */
function luminance(hex: string): number {
  const value = hex.replace("#", "");
  const [r, g, b] = [0, 2, 4].map((i) => {
    const c = parseInt(value.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}

/** 文字と下地の組み合わせ（どれも 4.5:1 以上にする。WCAG 2.1 の AA） */
const TEXT_PAIRS: [keyof Palette, keyof Palette][] = [
  ["ink", "canvas"],
  ["ink", "surface"],
  ["muted", "canvas"],
  ["muted", "surface"],
  ["brandText", "canvas"],
  ["brandText", "surface"],
  ["brandStrong", "brandSoft"],
  ["white", "brand"],
  ["white", "brand2"],
  ["onDanger", "danger"],
  ["ok", "okSoft"],
  ["warn", "warnSoft"],
  ["danger", "dangerSoft"],
  ["danger", "surface"],
];

describe("色（明暗。設計判断 116）", () => {
  afterEach(() => mockScheme.mockReturnValue("light"));

  it.each(["light", "dark"] as const)("%s：文字と下地の組み合わせが、読める濃さ", (scheme) => {
    const colors = palettes[scheme];
    const unreadable = TEXT_PAIRS.filter(
      ([text, background]) => contrast(colors[text], colors[background]) < 4.5,
    ).map(([text, background]) => `${text} の文字と ${background} の下地`);
    expect(unreadable).toEqual([]);
  });

  // RNTL 14 の renderHook は非同期
  it("端末の明暗に合わせて色が替わる（決められないときは明るい画面）", async () => {
    mockScheme.mockReturnValue("dark");
    expect((await renderHook(() => useColors())).result.current).toBe(palettes.dark);
    mockScheme.mockReturnValue("light");
    expect((await renderHook(() => useColors())).result.current).toBe(palettes.light);
    mockScheme.mockReturnValue(null);
    expect((await renderHook(() => useColors())).result.current).toBe(palettes.light);
  });

  it("makeStyles：明暗ごとに一度だけ作り、同じものを使い回す", async () => {
    const factory = jest.fn((colors: Palette) => ({ box: { backgroundColor: colors.surface } }));
    const useStyles = makeStyles(factory);

    const light = (await renderHook(() => useStyles())).result.current;
    expect(light.box.backgroundColor).toBe(palettes.light.surface);
    expect((await renderHook(() => useStyles())).result.current).toBe(light);

    mockScheme.mockReturnValue("dark");
    const dark = (await renderHook(() => useStyles())).result.current;
    expect(dark.box.backgroundColor).toBe(palettes.dark.surface);
    expect(factory).toHaveBeenCalledTimes(2);
  });
});
