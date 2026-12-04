import { createContext, useContext } from "react";
import { joinWithinPhrases } from "@sakini/shared";
import { Text as NativeText, StyleSheet, type TextProps } from "react-native";
import { bodyFont } from "@/fonts";
import { useColors } from "@/theme";

/** 文字の中の文字か（中の文字は、外の文字の色と書体を受け継ぐ） */
const InsideText = createContext(false);

/**
 * 写真の上の文字か（質問票の背景に、写真を入れたシャボン玉を浮かべた画面。設計判断 162・173）。
 * Screen が玉を浮かべている間だけ true にし、カードや塗りのボタンの中（地がある）は false に戻す
 */
export const OnPhoto = createContext(false);

/**
 * 写真の上の文字のふち（地の色をにじませ、髪などの濃い所に重なっても読めるようにする。Web の globals.css と同じ考え）
 */
const HALO = { textShadowOffset: { width: 0, height: 0 }, textShadowRadius: 6 } as const;

/**
 * 文字（React Native の Text の代わり。設計判断 116・155）。
 * 色を決めていない文字は、端末の明暗に合わせた文字の色（ink）にする。React Native の文字は、色を決めないと
 * 黒になり、ダークモードで読めなくなるため。文字の中の文字は、外の文字の色をそのまま受け継ぐ。
 * 書体を決めていない文字は、太さに合う Zen Kaku Gothic New にする。文字の中の文字は、太さを決めたときだけ選び直す。
 * 写真の上の文字には、地の色のふちを付ける（中の文字は、外の文字のふちを受け継ぐ）
 */
export function Text({ style, children, ...props }: TextProps) {
  const inside = useContext(InsideText);
  const onPhoto = useContext(OnPhoto);
  const colors = useColors();
  const flat = StyleSheet.flatten(style);
  const keepFont = flat?.fontFamily !== undefined || (inside && flat?.fontWeight === undefined);
  const font = keepFont ? null : bodyFont(flat?.fontWeight);
  const halo = onPhoto && !inside ? { ...HALO, textShadowColor: colors.canvas } : null;
  return (
    <InsideText.Provider value={true}>
      <NativeText {...props} style={[inside ? null : { color: colors.ink }, halo, style, font]}>
        {children}
      </NativeText>
    </InsideText.Provider>
  );
}

/**
 * 短い文言（ボタン・選択肢・見出しなど）を、区切りの良い所でだけ改行して出す（「リンクを／コピー」。
 * Web の components/phrases.tsx と同じ区切り。設計判断 186）。まとまりの中の文字の間に、見えない
 * WORD JOINER を入れる。読み上げ（TalkBack・VoiceOver）には、入れる前の文言を名前として渡す。
 * 押せる部品の側に名前（accessibilityLabel）があるときは labelled を付け、文字には名前を重ねない
 */
export function PhraseText({
  children,
  labelled = false,
  ...props
}: Omit<TextProps, "children"> & { children: string; labelled?: boolean }) {
  const joined = joinWithinPhrases(children);
  return (
    <Text accessibilityLabel={labelled || joined === children ? undefined : children} {...props}>
      {joined}
    </Text>
  );
}
