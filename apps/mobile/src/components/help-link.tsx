import { HELP_TEXT, type HelpTarget } from "@sakini/shared";
import { createContext, useContext } from "react";
import { Pressable } from "react-native";
import { font, makeStyles, space } from "@/theme";
import { Text } from "./text";

/** ヘルプ（Web の /help）を開く関数。AppProvider（lib/services.tsx）が渡す。外では何もしない（部品のテストなど） */
export const HelpContext = createContext<(target?: HelpTarget) => void>(() => undefined);

/** 「くわしく」：画面には1行だけ出し、詳しい説明はヘルプの答えへ（Web の HelpLink と同じ。設計判断 256） */
export function HelpLink({
  to,
  label,
  align = "left",
}: {
  /** ヘルプの中の行き先（質問か、見出し） */
  to: HelpTarget;
  /** 何についての「くわしく」か（読み上げ用。例：「年齢確認について、くわしく」） */
  label: string;
  align?: "left" | "right";
}) {
  const styles = useStyles();
  const open = useContext(HelpContext);
  return (
    <Pressable
      accessibilityRole="link"
      accessibilityLabel={`${label}について、${HELP_TEXT.more}`}
      onPress={() => open(to)}
      hitSlop={space.md}
      style={({ pressed }) => [
        align === "right" ? styles.right : styles.left,
        pressed && styles.pressed,
      ]}
    >
      <Text style={styles.label}>{HELP_TEXT.more}</Text>
    </Pressable>
  );
}

const useStyles = makeStyles((colors) => ({
  left: { alignSelf: "flex-start" },
  right: { alignSelf: "flex-end" },
  pressed: { opacity: 0.6 },
  label: { color: colors.muted, fontSize: font.small, textDecorationLine: "underline" },
}));
