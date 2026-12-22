import { useState, type ReactNode } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { TALK_TEXT, groupMessagesByDay } from "@sakini/shared";
import type { LogMessage } from "@/lib/proposals";
import { font, makeStyles, radius, space } from "@/theme";
import { Text } from "./text";

/**
 * AIどうしの会話ログ（Web の components/conversation-log.tsx と同じ）。自分の側の発言を右に出す。
 * collapseAfter を渡すと最初の何件かだけを見せ、残りは「続きを読む」で開く（残りが1〜2件なら畳まない）。
 * byDay を付けると、数晩の会話を「1日目」「2日目」…の見出しで区切る（畳まない。設計判断 197）。
 * more を渡すと、最後の発言の下に出す（会話の途中の「次は20時ごろに届きます。」など）。
 * myAction を渡すと、自分の側の発言の下に出す（「私らしくない」。設計判断 251）。
 * myAvatar を渡すと、自分の側の発言の名前の横に出す（あなたのAIのアバター。本人の画面だけ。設計判断 201）
 */
export function ConversationLog({
  messages,
  mySide,
  labels,
  collapseAfter,
  byDay = false,
  more,
  myAvatar,
  myAction,
}: {
  messages: LogMessage[];
  mySide: "a" | "b";
  labels: { a: string; b: string };
  collapseAfter?: number;
  byDay?: boolean;
  more?: string;
  myAvatar?: ReactNode;
  myAction?: (message: LogMessage) => ReactNode;
}) {
  const styles = useStyles();
  const [open, setOpen] = useState(false);
  if (messages.length === 0) {
    return <Text style={styles.muted}>会話の記録はありません。</Text>;
  }

  const item = (m: LogMessage) => {
    const mine = m.speaker === mySide;
    return (
      <View key={m.turn} style={styles.message}>
        <View style={[styles.item, mine ? styles.right : styles.left]}>
          {mine && myAvatar ? (
            <View style={styles.speakerRow}>
              {myAvatar}
              <Text style={styles.speaker}>{labels[m.speaker]}</Text>
            </View>
          ) : (
            <Text style={[styles.speaker, mine && styles.speakerRight]}>{labels[m.speaker]}</Text>
          )}
          <Text style={[styles.bubble, mine ? styles.bubbleMine : styles.bubbleTheirs]}>
            {m.content}
          </Text>
        </View>
        {/* 開いた欄が細くならないよう、吹き出しの幅の外に置く */}
        {mine && myAction ? myAction(m) : null}
      </View>
    );
  };
  const moreNote = more ? <Text style={styles.moreNote}>{more}</Text> : null;

  if (byDay) {
    return (
      <View style={styles.days}>
        {groupMessagesByDay(messages).map((group) => (
          <View key={group.day} style={styles.stack}>
            <View style={styles.dayHeading}>
              <View style={styles.rule} />
              <Text style={styles.dayLabel} accessibilityRole="header">
                {TALK_TEXT.dayLabel(group.day)}
              </Text>
              <View style={styles.rule} />
            </View>
            <View
              style={styles.stack}
              accessibilityLabel={`AIどうしの会話（${TALK_TEXT.dayLabel(group.day)}）`}
            >
              {group.messages.map(item)}
            </View>
          </View>
        ))}
        {moreNote}
      </View>
    );
  }

  const collapsible = collapseAfter !== undefined && messages.length > collapseAfter + 2;
  const visible = collapsible && !open ? messages.slice(0, collapseAfter) : messages;
  const rest = messages.length - visible.length;

  return (
    <View style={styles.stack} accessibilityLabel="AIどうしの会話">
      {visible.map(item)}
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
      {moreNote}
    </View>
  );
}

const useStyles = makeStyles((colors) => ({
  stack: { gap: space.md },
  days: { gap: space.xl },
  dayHeading: { flexDirection: "row", alignItems: "center", gap: space.md },
  rule: { flex: 1, height: StyleSheet.hairlineWidth, backgroundColor: colors.line },
  dayLabel: { color: colors.muted, fontSize: 12, fontWeight: "700" },
  moreNote: { color: colors.muted, fontSize: 12, textAlign: "center" },
  muted: { color: colors.muted, fontSize: font.small },
  message: { gap: space.xs },
  item: { maxWidth: "85%", gap: space.xs },
  left: { alignSelf: "flex-start" },
  right: { alignSelf: "flex-end" },
  speaker: { color: colors.muted, fontSize: 12 },
  speakerRight: { textAlign: "right" },
  speakerRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "flex-end",
    gap: space.xs,
  },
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
