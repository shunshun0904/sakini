import { useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import type { LogMessage } from "@/lib/proposals";
import { font, makeStyles, radius, space } from "@/theme";
import { Text } from "./text";

/**
 * AIどうしの会話ログ（Web の components/conversation-log.tsx と同じ）。自分の側の発言を右に出す。
 * collapseAfter を渡すと最初の何件かだけを見せ、残りは「続きを読む」で開く（残りが1〜2件なら畳まない）。
 */
export function ConversationLog({
  messages,
  mySide,
  labels,
  collapseAfter,
}: {
  messages: LogMessage[];
  mySide: "a" | "b";
  labels: { a: string; b: string };
  collapseAfter?: number;
}) {
  const styles = useStyles();
  const [open, setOpen] = useState(false);
  if (messages.length === 0) {
    return <Text style={styles.muted}>会話の記録はありません。</Text>;
  }
  const collapsible = collapseAfter !== undefined && messages.length > collapseAfter + 2;
  const visible = collapsible && !open ? messages.slice(0, collapseAfter) : messages;
  const rest = messages.length - visible.length;

  return (
    <View style={styles.stack} accessibilityLabel="AIどうしの会話">
      {visible.map((m) => {
        const mine = m.speaker === mySide;
        return (
          <View key={m.turn} style={[styles.item, mine ? styles.right : styles.left]}>
            <Text style={[styles.speaker, mine && styles.speakerRight]}>{labels[m.speaker]}</Text>
            <Text style={[styles.bubble, mine ? styles.bubbleMine : styles.bubbleTheirs]}>
              {m.content}
            </Text>
          </View>
        );
      })}
      {collapsible ? (
        <Pressable
          accessibilityRole="button"
          onPress={() => setOpen((value) => !value)}
          style={({ pressed }) => [styles.more, pressed && styles.pressed]}
        >
          <Text style={styles.moreLabel}>
            {open ? "会話の続きを閉じる" : `続きを読む（残り${rest}件）`}
          </Text>
        </Pressable>
      ) : null}
    </View>
  );
}

const useStyles = makeStyles((colors) => ({
  stack: { gap: space.md },
  muted: { color: colors.muted, fontSize: font.small },
  item: { maxWidth: "85%", gap: space.xs },
  left: { alignSelf: "flex-start" },
  right: { alignSelf: "flex-end" },
  speaker: { color: colors.muted, fontSize: 12 },
  speakerRight: { textAlign: "right" },
  bubble: {
    fontSize: font.small,
    lineHeight: 21,
    color: colors.ink,
    borderRadius: radius.lg,
    paddingHorizontal: space.lg,
    paddingVertical: space.sm,
    overflow: "hidden",
  },
  bubbleMine: { backgroundColor: colors.brandSoft },
  bubbleTheirs: {
    backgroundColor: colors.surface,
    borderColor: colors.line,
    borderWidth: StyleSheet.hairlineWidth,
  },
  more: {
    minHeight: 44,
    borderRadius: radius.pill,
    borderColor: colors.line,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  pressed: { opacity: 0.6 },
  moreLabel: { color: colors.brandStrong, fontSize: font.small, fontWeight: "700" },
}));
