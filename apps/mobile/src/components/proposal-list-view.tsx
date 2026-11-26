import { Pressable, StyleSheet, View } from "react-native";
import { COMPATIBILITY_TEXT, PROPOSAL_VIEW_LABELS, type ProposalView } from "@sakini/shared";
import { formatDateTime } from "@/lib/format";
import type { ProposalItem, ProposalList } from "@/lib/proposals";
import { font, makeStyles, radius, space } from "@/theme";
import { ProfilePhoto } from "./photo";
import { RiseIn } from "./motion";
import { Card, Muted, SectionTitle } from "./ui";
import { Text } from "./text";

const STRONG_PILL: ProposalView[] = ["awaiting_you", "matched"];

/**
 * AIマッチングしたお相手の一覧（Web の /proposals と同じ。新着と、これまでのお相手）。データを受け取って描くだけ。
 */
export function ProposalListView({
  data,
  onOpen,
}: {
  data: ProposalList;
  onOpen: (item: ProposalItem) => void;
}) {
  const styles = useStyles();
  const empty = data.fresh.length === 0 && data.past.length === 0;
  return (
    <View style={styles.stack}>
      {empty ? (
        <Card>
          <Text style={styles.emptyText}>
            まだAIマッチングしたお相手はいません。
            {data.phase === "prelaunch"
              ? "β版の公開から、あなたのAIがお相手と話し始めます。"
              : "毎晩、あなたのAIがお相手と話してみます。"}
          </Text>
        </Card>
      ) : null}

      {data.fresh.length > 0 ? (
        <View style={styles.section}>
          <SectionTitle>新しいAIマッチング</SectionTitle>
          {/* カードは順に浮かび上がる（設計判断 117） */}
          {data.fresh.map((item, index) => (
            <RiseIn key={item.id} delay={Math.min(index, 5) * 90}>
              <FreshCard item={item} onPress={() => onOpen(item)} />
            </RiseIn>
          ))}
        </View>
      ) : null}

      {data.past.length > 0 ? (
        <View style={styles.section}>
          <SectionTitle>これまでのお相手</SectionTitle>
          <View style={styles.grid}>
            {data.past.map((item) => (
              <PastCard key={item.id} item={item} onPress={() => onOpen(item)} />
            ))}
          </View>
        </View>
      ) : null}
    </View>
  );
}

function ageLabel(age: number | null): string {
  return age !== null ? `${age}歳` : "";
}

/** 新着のお相手（写真を大きく見せる。Web の components/proposal-card.tsx） */
function FreshCard({ item, onPress }: { item: ProposalItem; onPress: () => void }) {
  const styles = useStyles();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${item.name}さん ${ageLabel(item.age)} ${item.area ?? ""}`.trim()}
      onPress={onPress}
      style={({ pressed }) => [styles.freshCard, pressed && styles.pressed]}
    >
      <View>
        <ProfilePhoto name={item.name} url={item.photoUrl} />
        <View style={styles.badge}>
          <Text style={styles.badgeLabel}>✦ AIマッチング</Text>
        </View>
        {item.compatibility !== null ? (
          <View style={styles.compatibility} accessibilityLabel={COMPATIBILITY_TEXT.note}>
            <Text style={styles.compatibilityLabel}>
              {COMPATIBILITY_TEXT.label(item.compatibility)}
            </Text>
          </View>
        ) : null}
        <View style={styles.caption}>
          <Text style={styles.captionName}>
            {item.name}
            {item.age !== null ? <Text style={styles.captionAge}>　{item.age}歳</Text> : null}
          </Text>
          {item.area ? <Text style={styles.captionArea}>{item.area}</Text> : null}
        </View>
      </View>
      <View style={styles.freshBody}>
        {item.interests.length > 0 ? (
          <View style={styles.chips} accessibilityLabel="趣味">
            {item.interests.slice(0, 5).map((label) => (
              <Text key={label} style={styles.chip}>
                {label}
              </Text>
            ))}
          </View>
        ) : null}
        {item.highlight ? (
          <View style={styles.highlight}>
            <Text style={styles.highlightTitle}>✦ AIどうしの会話から</Text>
            <Text style={styles.body}>{item.highlight}</Text>
          </View>
        ) : null}
        <Muted>回答期限：{formatDateTime(item.expiresAt)}</Muted>
      </View>
    </Pressable>
  );
}

/** これまでのお相手（小さいカード。状態のラベルを写真の上に出す） */
function PastCard({ item, onPress }: { item: ProposalItem; onPress: () => void }) {
  const styles = useStyles();
  const strong = STRONG_PILL.includes(item.view);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${item.name}さん ${PROPOSAL_VIEW_LABELS[item.view]}`}
      onPress={onPress}
      style={({ pressed }) => [styles.pastCard, pressed && styles.pressed]}
    >
      <View>
        <ProfilePhoto name={item.name} url={item.photoUrl} aspectRatio={1} />
        <Text style={[styles.pill, strong ? styles.pillStrong : styles.pillSoft]}>
          {PROPOSAL_VIEW_LABELS[item.view]}
        </Text>
      </View>
      <Text style={styles.pastName} numberOfLines={1}>
        {item.name}
        {item.age !== null ? <Text style={styles.pastAge}> {item.age}歳</Text> : null}
      </Text>
    </Pressable>
  );
}

const useStyles = makeStyles((colors) => ({
  stack: { gap: space.xl },
  section: { gap: space.md },
  emptyText: { color: colors.muted, fontSize: font.small, lineHeight: 20, textAlign: "center" },
  pressed: { opacity: 0.85 },
  freshCard: {
    overflow: "hidden",
    borderRadius: radius.lg,
    borderColor: colors.line,
    borderWidth: StyleSheet.hairlineWidth,
    backgroundColor: colors.surface,
  },
  badge: {
    position: "absolute",
    left: space.md,
    top: space.md,
    borderRadius: radius.pill,
    backgroundColor: colors.glass,
    paddingHorizontal: space.md,
    paddingVertical: space.xs,
  },
  badgeLabel: { color: colors.brandStrong, fontSize: 12, fontWeight: "700" },
  compatibility: {
    position: "absolute",
    right: space.md,
    top: space.md,
    borderRadius: radius.pill,
    backgroundColor: colors.brand,
    paddingHorizontal: space.md,
    paddingVertical: space.xs,
  },
  compatibilityLabel: { color: colors.white, fontSize: 12, fontWeight: "800" },
  caption: {
    position: "absolute",
    left: 0,
    right: 0,
    bottom: 0,
    paddingHorizontal: space.lg,
    paddingTop: space.xxl,
    paddingBottom: space.md,
    backgroundColor: "rgba(44,49,53,0.45)",
  },
  captionName: { color: colors.white, fontSize: 24, fontWeight: "800" },
  captionAge: { fontSize: 18, fontWeight: "700" },
  captionArea: { color: colors.white, fontSize: font.small, opacity: 0.9 },
  freshBody: { padding: space.lg, gap: space.md },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
  chip: {
    color: colors.brandStrong,
    backgroundColor: colors.brandSoft,
    fontSize: 12,
    fontWeight: "700",
    borderRadius: radius.pill,
    paddingHorizontal: 10,
    paddingVertical: 2,
    overflow: "hidden",
  },
  highlight: {
    backgroundColor: colors.canvas,
    borderRadius: radius.md,
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
    gap: 2,
  },
  highlightTitle: { color: colors.brandStrong, fontSize: 12, fontWeight: "700" },
  body: { color: colors.ink, fontSize: font.small, lineHeight: 20 },
  grid: {
    flexDirection: "row",
    flexWrap: "wrap",
    justifyContent: "space-between",
    rowGap: space.md,
  },
  pastCard: {
    width: "48%",
    overflow: "hidden",
    borderRadius: radius.lg,
    borderColor: colors.line,
    borderWidth: StyleSheet.hairlineWidth,
    backgroundColor: colors.surface,
  },
  pill: {
    position: "absolute",
    left: space.sm,
    top: space.sm,
    fontSize: 11,
    fontWeight: "700",
    borderRadius: radius.pill,
    paddingHorizontal: space.sm,
    paddingVertical: 2,
    overflow: "hidden",
  },
  pillStrong: { color: colors.white, backgroundColor: colors.brand },
  pillSoft: { color: colors.muted, backgroundColor: colors.canvas },
  pastName: {
    color: colors.ink,
    fontSize: font.small,
    fontWeight: "700",
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
  },
  pastAge: { color: colors.muted, fontWeight: "400" },
}));
