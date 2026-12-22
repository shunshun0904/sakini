import { Pressable, StyleSheet, View } from "react-native";
import {
  COMPATIBILITY_TEXT,
  PROPOSAL_LIST_TEXT,
  PROPOSAL_VIEW_LABELS,
  TALK_TEXT,
  type ProposalView,
} from "@sakini/shared";
import type { ProposalItem, ProposalList } from "@/lib/proposals";
import { font, makeStyles, radius, space, useColors } from "@/theme";
import { HeartIcon } from "./icons";
import { LiveDot, RiseIn } from "./motion";
import { ProfilePhoto } from "./photo";
import { Card, SectionTitle } from "./ui";
import { Text } from "./text";

const STRONG_PILL: ProposalView[] = ["awaiting_you", "matched"];

/**
 * AIマッチングしたお相手の一覧（Web の /proposals と同じ）。会話が終わって返事を待っているお相手・
 * AI どうしが話している途中のお相手・お相手の返事待ち・これまでのお相手に分ける（設計判断 197・244）。データを受け取って描くだけ。
 */
export function ProposalListView({
  data,
  onOpen,
}: {
  data: ProposalList;
  onOpen: (item: ProposalItem) => void;
}) {
  const styles = useStyles();
  const empty = [data.waiting, data.talking, data.liked, data.past].every((x) => x.length === 0);
  return (
    <View style={styles.stack}>
      {empty ? (
        <Card>
          <Text style={styles.emptyText}>
            {PROPOSAL_LIST_TEXT.empty}
            {PROPOSAL_LIST_TEXT.emptyNext({
              prelaunch: data.phase === "prelaunch",
              autoMatching: data.autoMatching,
            })}
          </Text>
        </Card>
      ) : null}

      {(["waiting", "talking", "liked"] as const).map((key) =>
        data[key].length > 0 ? (
          <View key={key} style={styles.section}>
            <SectionTitle>{PROPOSAL_LIST_TEXT.sections[key]}</SectionTitle>
            {/* カードは順に浮かび上がる（設計判断 117） */}
            {data[key].map((item, index) => (
              <RiseIn key={item.id} delay={Math.min(index, 5) * 90}>
                <ProposalCard item={item} onPress={() => onOpen(item)} />
              </RiseIn>
            ))}
          </View>
        ) : null,
      )}

      {data.past.length > 0 ? (
        <View style={styles.section}>
          <SectionTitle>{PROPOSAL_LIST_TEXT.sections.past}</SectionTitle>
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

/**
 * 返事を待っているお相手・話している途中のお相手（写真を大きく見せる。Web の components/proposal-card.tsx）。
 * AI どうしが話している途中は、何日目かを出す（判定の理由と相性の目安は、会話が終わってから。設計判断 197）
 */
function ProposalCard({ item, onPress }: { item: ProposalItem; onPress: () => void }) {
  const colors = useColors();
  const styles = useStyles();
  const progress = item.talking ? TALK_TEXT.progress(item.talking.day, item.talking.days) : null;
  // 読み上げでは、名前と一緒に、話している途中か・返事の案内も伝える
  const label = [
    item.name + "さん",
    ageLabel(item.age),
    item.area ?? "",
    progress ?? "",
    item.talking?.next ?? "",
    item.note,
  ]
    .filter((part) => part !== "")
    .join(" ");
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      style={({ pressed }) => [styles.freshCard, pressed && styles.pressed]}
    >
      <View>
        {/* 写真がないときは、空いた場所を大きく取らない。見えなくなった人には、写真がないとは書かない */}
        <ProfilePhoto
          name={item.name}
          url={item.photoUrl}
          aspectRatio={item.photoUrl ? 4 / 5 : 4 / 3}
          note={item.area !== null}
        />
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
        {progress ? (
          <View>
            <View style={styles.progress}>
              <LiveDot />
              <Text style={styles.progressLabel}>{progress}</Text>
            </View>
            {/* 続きの届くころ（Web と同じ。設計判断 242） */}
            <Text style={styles.note}>{item.talking?.next}</Text>
          </View>
        ) : null}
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
            <Text style={styles.highlightTitle}>✦ {PROPOSAL_LIST_TEXT.highlight(item.talk)}</Text>
            <Text style={styles.body}>{item.highlight}</Text>
          </View>
        ) : null}
        <View style={styles.noteRow}>
          {item.view === "awaiting_partner" ? (
            <HeartIcon color={colors.heart} size={12} filled />
          ) : null}
          <Text style={styles.note}>{item.note}</Text>
        </View>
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
        <ProfilePhoto name={item.name} url={item.photoUrl} aspectRatio={1} note={false} />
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
  progress: { flexDirection: "row", alignItems: "center", gap: space.sm },
  progressLabel: { color: colors.brandStrong, fontSize: font.small, fontWeight: "700" },
  noteRow: { flexDirection: "row", alignItems: "center", gap: space.xs },
  note: { flexShrink: 1, color: colors.muted, fontSize: 12, lineHeight: 18 },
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
