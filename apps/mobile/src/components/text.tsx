import { createContext, useContext } from "react";
import { Text as NativeText, type TextProps } from "react-native";
import { useColors } from "@/theme";

/** 文字の中の文字か（中の文字は、外の文字の色を受け継ぐ） */
const InsideText = createContext(false);

/**
 * 文字（React Native の Text の代わり。設計判断 116）。
 * 色を決めていない文字は、端末の明暗に合わせた文字の色（ink）にする。React Native の文字は、色を決めないと
 * 黒になり、ダークモードで読めなくなるため。文字の中の文字は、外の文字の色をそのまま受け継ぐ
 */
export function Text({ style, children, ...props }: TextProps) {
  const inside = useContext(InsideText);
  const colors = useColors();
  return (
    <InsideText.Provider value={true}>
      <NativeText {...props} style={inside ? style : [{ color: colors.ink }, style]}>
        {children}
      </NativeText>
    </InsideText.Provider>
  );
}
