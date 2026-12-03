import { StyleSheet, useColorScheme } from "react-native";

/**
 * 色（Web の apps/web/src/app/globals.css とそろえる。設計判断 116）。
 * 明るい画面は「オーロラとすりガラス」、端末がダークモードなら「夜のネオン」。名前は同じで、値だけが替わる。
 * 塗り（白い文字を載せる）は brand と brand2、文字の色は brandText か brandStrong（ダークでは明るいティール）
 */
const light = {
  canvas: "#f4f8f8",
  surface: "#ffffff",
  ink: "#22292d",
  muted: "#5f6a70",
  line: "#dde7e6",
  brand: "#0e7c76",
  brand2: "#0b7f93",
  brandText: "#0e7c76",
  brandStrong: "#0a5f5b",
  brandSoft: "#e0f2f0",
  brandLight: "#7fd1c7",
  glow1: "#2dd4bf",
  glow2: "#38bdf8",
  glow3: "#a78bfa",
  heart: "#e8355f",
  ok: "#1f7a55",
  okSoft: "#e3f3ec",
  warn: "#8a5a12",
  warnSoft: "#fdf3dc",
  danger: "#b3362a",
  dangerSoft: "#fbe5e2",
  onDanger: "#ffffff",
  /** 画面を暗くする幕（明暗どちらでも暗い） */
  scrim: "#0a0f11",
  /** すりガラスの代わりの、半透明の面とふち */
  glass: "rgba(255, 255, 255, 0.82)",
  glassLine: "rgba(221, 231, 230, 0.75)",
  /** 画面の上のほうに、ティールの光がにじむ（オーロラの代わり） */
  auroraTop: "#d6f0ec",
  // 質問票の背景の写真に重ねる地の色（上は薄く、下に向かって濃く。人が写っていると分かる薄さにする。
  // Web の question-flow.tsx と同じ値。設計判断 136・162）
  backdropTop: "rgba(244,248,248,0.1)",
  backdropMiddle: "rgba(244,248,248,0.35)",
  backdropBottom: "rgba(244,248,248,0.8)",
  /** 本マッチングのお祝いの背景の終わり（ティールから紫へ。白い文字が読める濃さ） */
  celebrationEnd: "#4c3a9e",
  white: "#ffffff",
};

export type Palette = { readonly [K in keyof typeof light]: string };

const dark: Palette = {
  canvas: "#071012",
  surface: "#0f1b1e",
  ink: "#e4efee",
  muted: "#93a7a9",
  line: "#1f3236",
  brand: "#0e7c76",
  brand2: "#0b7f93",
  brandText: "#5ee6d6",
  brandStrong: "#5ee6d6",
  brandSoft: "#0e2b2c",
  brandLight: "#1f6f69",
  glow1: "#14b8a6",
  glow2: "#0ea5e9",
  glow3: "#8b5cf6",
  heart: "#e8355f",
  ok: "#4ccb8f",
  okSoft: "#0f2a1f",
  warn: "#f0b960",
  warnSoft: "#2c2310",
  danger: "#f08a80",
  dangerSoft: "#3a1a18",
  onDanger: "#2a0d0a",
  scrim: "#020506",
  glass: "rgba(15, 27, 30, 0.82)",
  glassLine: "rgba(31, 50, 54, 0.75)",
  auroraTop: "#0b2b2b",
  backdropTop: "rgba(7,16,18,0.15)",
  backdropMiddle: "rgba(7,16,18,0.45)",
  backdropBottom: "rgba(7,16,18,0.85)",
  celebrationEnd: "#3b2a85",
  white: "#ffffff",
};

export const palettes: { readonly light: Palette; readonly dark: Palette } = { light, dark };

/** 主のボタンなどのグラデーション（ティールから水色へ。expo-linear-gradient に渡す） */
export function brandGradient(colors: Palette): [string, string] {
  return [colors.brand, colors.brand2];
}

/** いまの端末の明暗に合わせた色 */
export function useColors(): Palette {
  return useColorScheme() === "dark" ? palettes.dark : palettes.light;
}

/** 質問票の背景の写真の濃さ（明暗ごと。Web の question-flow.tsx の opacity と同じ値。設計判断 162） */
export const BACKDROP_IMAGE_OPACITY = { light: 0.85, dark: 0.8 } as const;

/** いまの端末の明暗に合わせた、背景の写真の濃さ */
export function useBackdropImageOpacity(): number {
  return useColorScheme() === "dark" ? BACKDROP_IMAGE_OPACITY.dark : BACKDROP_IMAGE_OPACITY.light;
}

/** StyleSheet.create に渡せる形（React Native の型から取り出す） */
type Styles = Parameters<typeof StyleSheet.create>[0];

/**
 * 色を使う StyleSheet を、明暗ごとに一度だけ作る。
 *   const useStyles = makeStyles((colors) => ({ box: { backgroundColor: colors.surface } }));
 *   function Box() { const styles = useStyles(); ... }
 */
export function makeStyles<S extends Styles>(
  factory: (colors: Palette) => S & Styles,
): () => Readonly<S> {
  const cache = new Map<Palette, Readonly<S>>();
  return function useStyles(): Readonly<S> {
    const colors = useColors();
    let styles = cache.get(colors);
    if (!styles) {
      styles = StyleSheet.create<S>(factory(colors));
      cache.set(colors, styles);
    }
    return styles;
  };
}

export const space = {
  xs: 4,
  sm: 8,
  md: 12,
  lg: 16,
  xl: 24,
  xxl: 32,
} as const;

export const radius = {
  md: 12,
  lg: 16,
  card: 22,
  pill: 999,
} as const;

export const font = {
  small: 13,
  body: 15,
  lead: 16,
  title: 24,
} as const;
