import { createContext, useContext } from "react";
import { Text as NativeText, StyleSheet, type TextProps } from "react-native";
import { bodyFont } from "@/fonts";
import { useColors } from "@/theme";

/** 文字の中の文字か（中の文字は、外の文字の色と書体を受け継ぐ） */
const InsideText = createContext(false);

/**
 * 文字（React Native の Text の代わり。設計判断 116・155）。
 * 色を決めていない文字は、端末の明暗に合わせた文字の色（ink）にする。React Native の文字は、色を決めないと
 * 黒になり、ダークモードで読めなくなるため。文字の中の文字は、外の文字の色をそのまま受け継ぐ。
 * 書体を決めていない文字は、太さに合う Zen Kaku Gothic New にする。文字の中の文字は、太さを決めたときだけ選び直す
 */
export function Text({ style, children, ...props }: TextProps) {
  const inside = useContext(InsideText);
  const colors = useColors();
  const flat = StyleSheet.flatten(style);
  const keepFont = flat?.fontFamily !== undefined || (inside && flat?.fontWeight === undefined);
  const font = keepFont ? null : bodyFont(flat?.fontWeight);
  return (
    <InsideText.Provider value={true}>
      <NativeText {...props} style={[inside ? null : { color: colors.ink }, style, font]}>
        {children}
      </NativeText>
    </InsideText.Provider>
  );
}
