import { useEffect, useState, type ReactNode } from "react";
import { Animated, Easing, View, type DimensionValue } from "react-native";
import { useReducedMotion } from "@/lib/reduced-motion";
import { makeStyles, radius, space } from "@/theme";

/** 読み込み中の枠の形。home：ホーム、card：写真の大きなカード、rows：一覧と設定、profile：お相手のプロフィール、chat：やり取り */
export type LoadingKind = "home" | "card" | "rows" | "profile" | "chat";

/**
 * 読み込み中の枠（Web の components/app-loading.tsx と同じ考え。設計判断 239）。これから出る中身と同じ形の灰色の面を、
 * 全体でまとめて1つだけの動きで、ゆっくり明滅させる。「動きを減らす」がオンなら動かさない
 */
export function LoadingShape({ kind }: { kind: LoadingKind }) {
  const reduced = useReducedMotion();
  const [opacity] = useState(() => new Animated.Value(1));
  useEffect(() => {
    if (reduced) {
      opacity.setValue(1);
      return;
    }
    const fade = (toValue: number) =>
      Animated.timing(opacity, {
        toValue,
        duration: 700,
        easing: Easing.inOut(Easing.quad),
        useNativeDriver: true,
      });
    const animation = Animated.loop(Animated.sequence([fade(0.45), fade(1)]));
    animation.start();
    return () => animation.stop();
  }, [reduced, opacity]);
  const styles = useStyles();
  return (
    <Animated.View
      accessible
      accessibilityRole="progressbar"
      accessibilityLabel="読み込んでいます"
      testID={`loading-${kind}`}
      style={[styles.group, { opacity }]}
    >
      {SHAPES[kind]()}
    </Animated.View>
  );
}

const SHAPES: Record<LoadingKind, () => ReactNode> = {
  home: () => (
    <>
      <Bar width="40%" />
      <Bar width="90%" height={26} />
      <CardShape />
    </>
  ),
  card: () => <CardShape />,
  rows: () => <RowsShape />,
  profile: () => (
    <>
      <Photo />
      <Bar width="50%" height={26} />
      <Bar width="35%" />
      <Bar width="100%" />
      <Bar width="80%" />
    </>
  ),
  chat: () => (
    <>
      <Bubble width="60%" />
      <Bubble width="50%" mine />
      <Bubble width="70%" height={64} />
      <Bubble width="40%" mine />
    </>
  ),
};

function Bar({ width, height = 14 }: { width: DimensionValue; height?: number }) {
  const styles = useStyles();
  return <View style={[styles.fill, { width, height, borderRadius: height / 2 }]} />;
}

function Photo() {
  const styles = useStyles();
  return <View style={[styles.fill, styles.photo]} />;
}

function Bubble({
  width,
  height = 40,
  mine = false,
}: {
  width: DimensionValue;
  height?: number;
  mine?: boolean;
}) {
  const styles = useStyles();
  return (
    <View style={[styles.fill, styles.bubble, { width, height }, mine ? styles.mine : null]} />
  );
}

/** お相手がまだいない人もいるので、本物の写真より低くしておく（Web と同じ） */
function CardShape() {
  const styles = useStyles();
  return (
    <View style={styles.card}>
      <View style={[styles.fill, styles.cardPhoto]} />
      <Bar width="75%" />
      <Bar width="50%" />
    </View>
  );
}

function RowsShape() {
  const styles = useStyles();
  return (
    <View style={styles.card}>
      {[0, 1, 2, 3].map((i) => (
        <View key={i} style={styles.row}>
          <View style={[styles.fill, styles.face]} />
          <View style={styles.rowText}>
            <Bar width="35%" />
            <Bar width="75%" height={12} />
          </View>
        </View>
      ))}
    </View>
  );
}

const useStyles = makeStyles((colors) => ({
  group: { gap: space.md },
  fill: { backgroundColor: colors.line },
  photo: { width: "100%", aspectRatio: 4 / 5, borderRadius: radius.card },
  cardPhoto: { width: "100%", height: 240, borderRadius: radius.card },
  card: {
    gap: space.md,
    padding: space.lg,
    borderRadius: radius.card,
    backgroundColor: colors.surface,
  },
  row: { flexDirection: "row", alignItems: "center", gap: space.md },
  rowText: { flex: 1, gap: space.sm },
  face: { width: 48, height: 48, borderRadius: 24 },
  bubble: { borderRadius: 18 },
  mine: { alignSelf: "flex-end" },
}));
