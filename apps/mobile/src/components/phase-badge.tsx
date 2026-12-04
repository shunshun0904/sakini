import { phaseBadge, shouldShowPhaseNotice, type ServicePhase } from "@sakini/shared";
import { LinearGradient } from "expo-linear-gradient";
import { useEffect, useState, type ReactNode } from "react";
import { Modal, Pressable, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { phaseNotices, type PhaseNoticeStore } from "@/lib/phase-notice";
import { brandGradient, columnStyle, font, makeStyles, radius, space, useColors } from "@/theme";
import { Text } from "./text";
import { Button } from "./ui";

/**
 * 画面の右上の角（上の時計などの下）にかける、斜めの帯（設計判断 140。Web の components/phase-badge.tsx と同じ形）。
 * 押す操作のじゃまをしない飾り。読み上げは、最初に出すお知らせが受け持つ。正式公開の後は出さない
 */
export function PhaseRibbon({ phase }: { phase: ServicePhase | null }) {
  const colors = useColors();
  const styles = useStyles();
  const insets = useSafeAreaInsets();
  const badge = phase ? phaseBadge(phase) : null;
  if (!badge) return null;
  return (
    <View
      pointerEvents="none"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={[styles.corner, { top: insets.top }]}
      testID="phase-ribbon"
    >
      <LinearGradient
        colors={brandGradient(colors)}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 0 }}
        style={styles.band}
      >
        <Text style={styles.bandText}>{badge.ribbon}</Text>
      </LinearGradient>
    </View>
  );
}

/**
 * 事前登録・β版であることを、最初に1回だけ知らせる（設計判断 140）。端末ごとに覚え、段階が変わったらもう一度1回出す。
 * 「わかりました」・外側を押す・戻るのどれで閉じても、見たことにする
 */
export function PhaseNotice({
  phase,
  store = phaseNotices,
}: {
  phase: ServicePhase | null;
  store?: PhaseNoticeStore;
}) {
  const styles = useStyles();
  const [open, setOpen] = useState(false);
  const badge = phase ? phaseBadge(phase) : null;

  useEffect(() => {
    if (!phase) return;
    let active = true;
    void store.seen().then((seen) => {
      if (active && shouldShowPhaseNotice(phase, seen)) setOpen(true);
    });
    return () => {
      active = false;
    };
  }, [phase, store]);

  function close() {
    setOpen(false);
    if (phase) void store.remember(phase);
  }

  if (!badge) return null;
  return (
    <Modal visible={open} transparent animationType="fade" onRequestClose={close}>
      <Pressable style={styles.overlay} onPress={close} accessibilityLabel="閉じる">
        <Pressable style={styles.sheet} onPress={() => undefined} accessibilityViewIsModal>
          <View style={styles.pill}>
            <Text style={styles.pillText}>{badge.ribbon}</Text>
          </View>
          <Text style={styles.title} accessibilityRole="header">
            {badge.title}
          </Text>
          <View style={styles.body}>
            {badge.body.map((line) => (
              <Text key={line} style={styles.line}>
                {line}
              </Text>
            ))}
          </View>
          <Button onPress={close}>わかりました</Button>
        </Pressable>
      </Pressable>
    </Modal>
  );
}

/** 画面（Screen）に、右上の帯と、最初に1回だけのお知らせを重ねる（ログインとホームで使う） */
export function PhaseFrame({
  phase,
  children,
}: {
  phase: ServicePhase | null;
  children: ReactNode;
}) {
  const styles = useStyles();
  return (
    <View style={styles.frame}>
      {children}
      <PhaseRibbon phase={phase} />
      <PhaseNotice phase={phase} />
    </View>
  );
}

/** 角の大きさと帯の位置（帯の中心が、角から 34 の所を通る。Web と同じ数） */
const CORNER = 84;
const BAND = { width: 120, height: 22, top: 13 };

const useStyles = makeStyles((colors) => ({
  frame: { flex: 1 },
  corner: {
    position: "absolute",
    right: 0,
    width: CORNER,
    height: CORNER,
    overflow: "hidden",
  },
  band: {
    position: "absolute",
    left: 0,
    top: BAND.top,
    width: BAND.width,
    height: BAND.height,
    alignItems: "center",
    justifyContent: "center",
    transform: [{ rotate: "45deg" }],
    shadowColor: colors.scrim,
    shadowOpacity: 0.3,
    shadowRadius: 4,
    shadowOffset: { width: 0, height: 2 },
    elevation: 3,
  },
  bandText: { color: colors.white, fontSize: 11, fontWeight: "800", letterSpacing: 0.6 },
  // 画面を暗くする幕（scrim に 50% の透明度を付ける）
  overlay: {
    flex: 1,
    justifyContent: "center",
    padding: space.xl,
    backgroundColor: `${colors.scrim}80`,
  },
  // 大きい画面では、スマホの幅で中央に出す（設計判断 187）
  sheet: {
    ...columnStyle,
    backgroundColor: colors.surface,
    borderRadius: 28,
    padding: space.xl,
    gap: space.md,
  },
  pill: {
    alignSelf: "flex-start",
    backgroundColor: colors.brand,
    borderRadius: radius.pill,
    paddingHorizontal: 10,
    paddingVertical: 2,
  },
  pillText: { color: colors.white, fontSize: 12, fontWeight: "700" },
  title: { color: colors.ink, fontSize: 18, fontWeight: "800", lineHeight: 26 },
  body: { gap: space.sm },
  line: { color: colors.muted, fontSize: font.small, lineHeight: 20 },
}));
