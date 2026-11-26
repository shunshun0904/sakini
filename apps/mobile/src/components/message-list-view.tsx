import { Pressable, ScrollView, StyleSheet, View } from "react-native";
import { formatChatListTime } from "@/lib/format";
import type { MatchItem, MatchList } from "@/lib/messages";
import { font, makeStyles, radius, space } from "@/theme";
import { Avatar } from "./photo";
import { Card, SectionTitle } from "./ui";
import { Text } from "./text";

/** 最後のメッセージの行。読む権利がないときは本文の代わりに案内を出す（Web と同じ文言） */
function lastLine(m: MatchItem): string {
  if (m.lastMessage) return m.lastMessage;
  return m.lastMessageAt
    ? "メッセージが届いています（有料会員で読めます）"
    : "メッセージはありません";
}

/**
 * メッセージ一覧（Web の /messages と同じ。新しい本マッチングと、やりとり）。データを受け取って描くだけ。
 */
export function MessageListView({
  data,
  onOpen,
  now,
}: {
  data: MatchList;
  onOpen: (matchId: string) => void;
  /** テストで「今日・昨日」を決めるため */
  now?: Date;
}) {
  const styles = useStyles();
  if (data.fresh.length === 0 && data.talks.length === 0) {
    return (
      <Card>
        <Text style={styles.emptyText}>
          まだ本マッチングしたお相手はいません。AIマッチングしたお相手とお互いに「いいね」すると本マッチング。ここでメッセージできるようになります。
        </Text>
      </Card>
    );
  }
  return (
    <View style={styles.stack}>
      {data.fresh.length > 0 ? (
        <View style={styles.section}>
          <SectionTitle>新しい本マッチング</SectionTitle>
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.freshRow}
          >
            {data.fresh.map((m) => (
              <Pressable
                key={m.id}
                accessibilityRole="button"
                accessibilityLabel={`${m.name}さんとのメッセージ`}
                onPress={() => onOpen(m.id)}
                style={({ pressed }) => [styles.freshItem, pressed && styles.pressed]}
              >
                <Avatar name={m.name} url={m.photoUrl} size={64} />
                <Text style={styles.freshName} numberOfLines={1}>
                  {m.name}
                </Text>
              </Pressable>
            ))}
          </ScrollView>
        </View>
      ) : null}

      {data.talks.length > 0 ? (
        <View style={styles.section}>
          <SectionTitle>やりとり</SectionTitle>
          <View style={styles.list}>
            {data.talks.map((m, index) => (
              <Pressable
                key={m.id}
                accessibilityRole="button"
                accessibilityLabel={`${m.name}さんとのメッセージ${m.closed ? "（終了）" : ""}${m.unread > 0 ? `、未読${m.unread}件` : ""}`}
                onPress={() => onOpen(m.id)}
                style={({ pressed }) => [
                  styles.row,
                  index > 0 && styles.rowDivider,
                  m.closed && styles.closed,
                  pressed && styles.pressed,
                ]}
              >
                <Avatar name={m.name} url={m.photoUrl} />
                <View style={styles.rowText}>
                  <Text style={styles.rowName}>
                    {m.name}
                    {m.closed ? <Text style={styles.closedLabel}>　終了</Text> : null}
                  </Text>
                  <Text
                    style={[styles.preview, m.unread > 0 && styles.previewUnread]}
                    numberOfLines={1}
                  >
                    {lastLine(m)}
                  </Text>
                </View>
                <View style={styles.rowMeta}>
                  <Text style={styles.time}>
                    {formatChatListTime(m.lastMessageAt ?? m.createdAt, now)}
                  </Text>
                  {m.unread > 0 ? <Text style={styles.badge}>{m.unread}</Text> : null}
                </View>
              </Pressable>
            ))}
          </View>
        </View>
      ) : null}
    </View>
  );
}

const useStyles = makeStyles((colors) => ({
  stack: { gap: space.xl },
  section: { gap: space.md },
  emptyText: { color: colors.muted, fontSize: font.small, lineHeight: 20, textAlign: "center" },
  pressed: { opacity: 0.7 },
  freshRow: { gap: space.lg },
  freshItem: { width: 80, alignItems: "center", gap: 6 },
  freshName: { color: colors.ink, fontSize: 12, fontWeight: "700", maxWidth: 80 },
  list: {
    borderRadius: radius.lg,
    borderColor: colors.line,
    borderWidth: StyleSheet.hairlineWidth,
    backgroundColor: colors.surface,
    overflow: "hidden",
  },
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.md,
    paddingHorizontal: space.lg,
    paddingVertical: space.md,
  },
  rowDivider: { borderTopColor: colors.line, borderTopWidth: StyleSheet.hairlineWidth },
  closed: { opacity: 0.6 },
  rowText: { flex: 1, gap: 2 },
  rowName: { color: colors.ink, fontSize: font.body, fontWeight: "700" },
  closedLabel: { color: colors.muted, fontSize: 12, fontWeight: "400" },
  preview: { color: colors.muted, fontSize: font.small },
  previewUnread: { color: colors.ink, fontWeight: "700" },
  rowMeta: { alignItems: "flex-end", gap: space.xs },
  time: { color: colors.muted, fontSize: 12 },
  badge: {
    minWidth: 20,
    textAlign: "center",
    color: colors.white,
    backgroundColor: colors.brand,
    fontSize: 11,
    fontWeight: "700",
    lineHeight: 20,
    borderRadius: 10,
    paddingHorizontal: 6,
    overflow: "hidden",
  },
}));
