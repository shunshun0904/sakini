import { StyleSheet, useColorScheme, useWindowDimensions } from "react-native";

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
  // 質問票の背景のシャボン玉（写真のない玉の地・白いふち・影。Web の globals.css の .question-bubble と同じ値。
  // 設計判断 173）
  bubbleFill: "rgba(255,255,255,0.18)",
  bubbleEdge: "rgba(255,255,255,0.9)",
  bubbleShadow: "0px 10px 26px rgba(14,124,118,0.22)",
  /** 本マッチングのお祝いの背景の終わり（ティールから紫へ。白い文字が読める濃さ） */
  celebrationEnd: "#4c3a9e",
  // 「LINEでログイン」のボタン（LINE のログインボタンのデザインガイドラインの色。明暗で替えない。設計判断 212）
  /** 地 */
  lineLogin: "#06C755",
  /** LINE のアイコンと文字の間の縦線（黒の8%） */
  lineLoginSeparator: "rgba(0, 0, 0, 0.08)",
  /** 押したときに、ボタン全体に重ねる黒の30% */
  lineLoginPressed: "rgba(0, 0, 0, 0.3)",
  /** 押せないときの文字とアイコン（#1E1E1E の20%。地は白） */
  lineLoginDisabledText: "rgba(30, 30, 30, 0.2)",
  /** 押せないときのふちと縦線（#E5E5E5 の60%） */
  lineLoginDisabledLine: "rgba(229, 229, 229, 0.6)",
  // 「Googleアカウントで続ける」のボタン（Google のブランドの決まりの色。明暗で替える。設計判断 262）
  /** 地 */
  googleLogin: "#FFFFFF",
  /** ふち */
  googleLoginLine: "#747775",
  /** 文字 */
  googleLoginText: "#1F1F1F",
  /** 押したときに、地の上に重ねる色（文字の色の12%） */
  googleLoginPressed: "rgba(31, 31, 31, 0.12)",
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
  bubbleFill: "rgba(94,230,214,0.06)",
  bubbleEdge: "rgba(190,255,247,0.55)",
  bubbleShadow: "0px 0px 24px rgba(20,184,166,0.3)",
  celebrationEnd: "#3b2a85",
  // LINE のボタンの色は、LINE のガイドラインのとおり明暗で替えない
  lineLogin: "#06C755",
  lineLoginSeparator: "rgba(0, 0, 0, 0.08)",
  lineLoginPressed: "rgba(0, 0, 0, 0.3)",
  lineLoginDisabledText: "rgba(30, 30, 30, 0.2)",
  lineLoginDisabledLine: "rgba(229, 229, 229, 0.6)",
  googleLogin: "#131314",
  googleLoginLine: "#8E918F",
  googleLoginText: "#E3E3E3",
  googleLoginPressed: "rgba(227, 227, 227, 0.12)",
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

/**
 * 画面の中身の幅の上限（設計判断 187）。大きい画面（タブレット・折りたたみの端末を開いたとき）では、
 * 中身をスマホの幅で中央に置く。Android 16 は、最小幅 600dp 以上の画面では縦の固定（app.json の
 * orientation）を無視して横向きにも広げるため。スマホ（幅 430 前後まで）では効かない
 */
export const SCREEN_MAX_WIDTH = 480;

/** 中身を SCREEN_MAX_WIDTH の幅で中央に置く（背景は画面いっぱいのまま、中身を包む部品に付ける） */
export const columnStyle = {
  width: "100%",
  maxWidth: SCREEN_MAX_WIDTH,
  alignSelf: "center",
} as const;

/**
 * 画面が SCREEN_MAX_WIDTH より広いときの、左右それぞれの余り。背景と区切りの線を画面いっぱいにしたまま、
 * 中身を余白で中央へ寄せる所（メッセージの画面の上のバーと入力欄など）に足す
 */
export function useSideInset(): number {
  const { width } = useWindowDimensions();
  return Math.max(0, Math.floor((width - SCREEN_MAX_WIDTH) / 2));
}
