// 太さごとの入口から読む（パッケージの入口から読むと、使わない太さまですべてアプリに入るため）
import { CormorantGaramond_600SemiBold } from "@expo-google-fonts/cormorant-garamond/600SemiBold";
import { ZenKakuGothicNew_400Regular } from "@expo-google-fonts/zen-kaku-gothic-new/400Regular";
import { ZenKakuGothicNew_500Medium } from "@expo-google-fonts/zen-kaku-gothic-new/500Medium";
import type { TextStyle } from "react-native";

/**
 * 文字の書体（設計判断 155。Web と同じ）。全体は細めのゴシック（Zen Kaku Gothic New）、ロゴと大きな数字は
 * 欧文のセリフ（Cormorant Garamond）。どちらも Google Fonts（SIL Open Font License 1.1。商用で使える）。
 * アプリにはファイルを丸ごと入れるので、使う太さだけにする（ゴシックは Regular と Medium、セリフは SemiBold。合わせて約5MB）
 */
export const FONT_FILES = {
  ZenKakuGothicNew_400Regular,
  ZenKakuGothicNew_500Medium,
  CormorantGaramond_600SemiBold,
};

export const fontFamily = {
  /** 本文 */
  regular: "ZenKakuGothicNew_400Regular",
  /** 太字（Web の font-bold と同じく、細めの Medium で描く） */
  medium: "ZenKakuGothicNew_500Medium",
  /** ロゴと大きな数字 */
  display: "CormorantGaramond_600SemiBold",
} as const;

/** 名前で書く太さのうち、Medium で描くもの（それ以外の名前は Regular） */
const MEDIUM_NAMES = new Set(["bold", "medium", "semibold", "heavy", "black", "condensedBold"]);

function isMediumOrHeavier(weight: TextStyle["fontWeight"]): boolean {
  if (weight === undefined) return false;
  if (typeof weight === "number") return weight >= 500;
  const numeric = Number(weight);
  return Number.isNaN(numeric) ? MEDIUM_NAMES.has(weight) : numeric >= 500;
}

/** 書体を読めなかったとき（起動の画面のあとも端末の書体で続ける）は false にする */
let customFontsReady = true;

export function disableCustomFonts(): void {
  customFontsReady = false;
}

/**
 * 太さ（fontWeight）から本文の書体を選ぶ。500 以上と bold などは Medium、それ以外は Regular。
 * 書体のファイルが太さごとに分かれているので、fontWeight は "normal" に戻す（端末が太字を重ねて描かないように）。
 * 書体を読めなかったときは何も変えない（null）
 */
export function bodyFont(
  weight: TextStyle["fontWeight"],
): Pick<TextStyle, "fontFamily" | "fontWeight"> | null {
  if (!customFontsReady) return null;
  return {
    fontFamily: isMediumOrHeavier(weight) ? fontFamily.medium : fontFamily.regular,
    fontWeight: "normal",
  };
}
