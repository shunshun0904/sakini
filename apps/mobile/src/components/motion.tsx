import { LinearGradient } from "expo-linear-gradient";
import { useEffect, useState, type ReactNode } from "react";
import {
  Animated,
  Easing,
  StyleSheet,
  View,
  useWindowDimensions,
  type StyleProp,
  type ViewStyle,
} from "react-native";
import { useReducedMotion } from "@/lib/reduced-motion";
import { useColors, type Palette } from "@/theme";
import { HeartIcon, SparkleIcon } from "./icons";

/**
 * 動きの部品（Web の globals.css の動きに合わせる。設計判断 116・117）。
 * どれも、端末で「視差効果を減らす」（動きを減らす）がオンなら動かさず、最後の形だけを見せる
 */

/** 飾りなので読み上げない */
const HIDDEN = {
  accessibilityElementsHidden: true,
  importantForAccessibility: "no-hide-descendants",
} as const;

/** 開いたときに、下から浮かび上がる（delay で順に出せる） */
export function RiseIn({
  delay = 0,
  style,
  children,
}: {
  delay?: number;
  style?: StyleProp<ViewStyle>;
  children: ReactNode;
}) {
  const reduced = useReducedMotion();
  const [progress] = useState(() => new Animated.Value(0));
  useEffect(() => {
    if (reduced) {
      progress.setValue(1);
      return;
    }
    const animation = Animated.timing(progress, {
      toValue: 1,
      duration: 560,
      delay,
      easing: Easing.out(Easing.exp),
      useNativeDriver: true,
    });
    animation.start();
    return () => animation.stop();
  }, [reduced, delay, progress]);
  const translateY = progress.interpolate({ inputRange: [0, 1], outputRange: [16, 0] });
  return (
    <Animated.View style={[style, { opacity: progress, transform: [{ translateY }] }]}>
      {children}
    </Animated.View>
  );
}

/** 左右から寄ってくる（本マッチングのお祝いの、2人の写真） */
export function SlideIn({
  from,
  delay = 0,
  children,
}: {
  from: "left" | "right";
  delay?: number;
  children: ReactNode;
}) {
  const reduced = useReducedMotion();
  const [progress] = useState(() => new Animated.Value(0));
  useEffect(() => {
    if (reduced) {
      progress.setValue(1);
      return;
    }
    const animation = Animated.spring(progress, {
      toValue: 1,
      delay,
      speed: 9,
      bounciness: 6,
      useNativeDriver: true,
    });
    animation.start();
    return () => animation.stop();
  }, [reduced, delay, progress]);
  const sign = from === "left" ? -1 : 1;
  const translateX = progress.interpolate({ inputRange: [0, 1], outputRange: [72 * sign, 0] });
  const rotate = progress.interpolate({
    inputRange: [0, 1],
    outputRange: [`${8 * sign}deg`, "0deg"],
  });
  const opacity = progress.interpolate({ inputRange: [0, 0.4, 1], outputRange: [0, 1, 1] });
  return (
    <Animated.View style={{ opacity, transform: [{ translateX }, { rotate }] }}>
      {children}
    </Animated.View>
  );
}

/** ぽんと弾んで出る（ハートなど） */
export function PopIn({ delay = 0, children }: { delay?: number; children: ReactNode }) {
  const reduced = useReducedMotion();
  const [scale] = useState(() => new Animated.Value(0));
  useEffect(() => {
    if (reduced) {
      scale.setValue(1);
      return;
    }
    const animation = Animated.spring(scale, {
      toValue: 1,
      delay,
      speed: 12,
      bounciness: 14,
      useNativeDriver: true,
    });
    animation.start();
    return () => animation.stop();
  }, [reduced, delay, scale]);
  return <Animated.View style={{ transform: [{ scale }] }}>{children}</Animated.View>;
}

/** 脈打つ（いいねのハート） */
export function Heartbeat({ children }: { children: ReactNode }) {
  const reduced = useReducedMotion();
  const [scale] = useState(() => new Animated.Value(1));
  useEffect(() => {
    if (reduced) {
      scale.setValue(1);
      return;
    }
    const beat = (to: number, duration: number) =>
      Animated.timing(scale, { toValue: to, duration, useNativeDriver: true });
    const animation = Animated.loop(
      Animated.sequence([
        beat(1.22, 140),
        beat(0.96, 120),
        beat(1.12, 120),
        beat(1, 160),
        Animated.delay(1400),
      ]),
    );
    animation.start();
    return () => animation.stop();
  }, [reduced, scale]);
  return <Animated.View style={{ transform: [{ scale }] }}>{children}</Animated.View>;
}

/** ゆっくり上下に浮かぶ（あなたのAIのアバター。Web の animate-float：7秒で 8 だけ上がって戻る。設計判断 201） */
export function Float({ children }: { children: ReactNode }) {
  const reduced = useReducedMotion();
  const [lift] = useState(() => new Animated.Value(0));
  useEffect(() => {
    if (reduced) {
      lift.setValue(0);
      return;
    }
    const half = (to: number) =>
      Animated.timing(lift, {
        toValue: to,
        duration: 3500,
        easing: Easing.inOut(Easing.sin),
        useNativeDriver: true,
      });
    const animation = Animated.loop(Animated.sequence([half(1), half(0)]));
    animation.start();
    return () => animation.stop();
  }, [reduced, lift]);
  const translateY = lift.interpolate({ inputRange: [0, 1], outputRange: [0, -8] });
  return <Animated.View style={{ transform: [{ translateY }] }}>{children}</Animated.View>;
}

/**
 * あなたのAIの光の玉（Web の AiOrb）。光の粒がまわりを回り、玉がゆっくり息をする。
 * AIが話す前の待ち時間に、AIが動いていることを見せる
 */
export function AiOrb({ size = 72 }: { size?: number }) {
  const colors = useColors();
  const reduced = useReducedMotion();
  const [spin] = useState(() => new Animated.Value(0));
  const [breath] = useState(() => new Animated.Value(0));
  useEffect(() => {
    if (reduced) {
      spin.setValue(0);
      breath.setValue(0);
      return;
    }
    const turn = Animated.loop(
      Animated.timing(spin, {
        toValue: 1,
        duration: 7000,
        easing: Easing.linear,
        useNativeDriver: true,
      }),
    );
    const ease = Easing.inOut(Easing.sin);
    const breathe = Animated.loop(
      Animated.sequence([
        Animated.timing(breath, {
          toValue: 1,
          duration: 1600,
          easing: ease,
          useNativeDriver: true,
        }),
        Animated.timing(breath, {
          toValue: 0,
          duration: 1600,
          easing: ease,
          useNativeDriver: true,
        }),
      ]),
    );
    turn.start();
    breathe.start();
    return () => {
      turn.stop();
      breathe.stop();
    };
  }, [reduced, spin, breath]);
  const rotate = spin.interpolate({ inputRange: [0, 1], outputRange: ["0deg", "360deg"] });
  const rotateBack = spin.interpolate({ inputRange: [0, 1], outputRange: ["0deg", "-220deg"] });
  const scale = breath.interpolate({ inputRange: [0, 1], outputRange: [1, 1.06] });
  const inner = size + 20;
  const outer = size + 38;
  return (
    <View {...HIDDEN} style={[styles.orbBox, { width: outer + 8, height: outer + 8 }]}>
      <Orbit diameter={inner} rotate={rotate} line={colors.glow1} dot={colors.glow2} />
      <Orbit diameter={outer} rotate={rotateBack} line={colors.glow3} dot={colors.glow3} />
      <Animated.View
        style={[
          styles.orbCore,
          {
            width: size,
            height: size,
            borderRadius: size / 2,
            shadowColor: colors.glow1,
            transform: [{ scale }],
          },
        ]}
      >
        <LinearGradient
          colors={[colors.glow1, colors.brand2, colors.glow3]}
          start={{ x: 0.2, y: 0.1 }}
          end={{ x: 0.9, y: 1 }}
          style={[StyleSheet.absoluteFill, { borderRadius: size / 2 }]}
        />
        <View
          style={[
            styles.orbShine,
            { top: size * 0.14, left: size * 0.2, width: size * 0.32, height: size * 0.18 },
          ]}
        />
        <SparkleIcon color={colors.white} size={Math.round(size * 0.42)} />
      </Animated.View>
    </View>
  );
}

function Orbit({
  diameter,
  rotate,
  line,
  dot,
}: {
  diameter: number;
  rotate: Animated.AnimatedInterpolation<string>;
  line: string;
  dot: string;
}) {
  return (
    <Animated.View
      style={[
        styles.orbit,
        {
          width: diameter,
          height: diameter,
          borderRadius: diameter / 2,
          borderColor: line,
          transform: [{ rotate }],
        },
      ]}
    >
      <View style={[styles.orbitDot, { backgroundColor: dot, shadowColor: dot }]} />
    </Animated.View>
  );
}

/** 紙吹雪の色（光の色・いいねの色・白） */
function confettiColors(colors: Palette): string[] {
  return [colors.glow1, colors.glow2, colors.glow3, colors.heart, colors.white];
}

/** 本マッチングの紙吹雪（毎回同じ並びにする） */
export function Confetti({ count = 26 }: { count?: number }) {
  const colors = useColors();
  const reduced = useReducedMotion();
  const { width, height } = useWindowDimensions();
  const [pieces] = useState(() =>
    Array.from({ length: count }, (_, i) => ({
      progress: new Animated.Value(0),
      left: ((i * 37 + 11) % 100) / 100,
      delay: ((i * 53) % 100) * 26,
      duration: 2800 + ((i * 29) % 100) * 22,
      w: 6 + (i % 3) * 2,
      h: 10 + (i % 4) * 2,
      turn: (i * 47) % 360,
      drift: ((i * 61) % 80) - 40,
    })),
  );
  useEffect(() => {
    if (reduced) return;
    const animations = pieces.map((piece) =>
      Animated.sequence([
        Animated.delay(piece.delay),
        Animated.loop(
          Animated.timing(piece.progress, {
            toValue: 1,
            duration: piece.duration,
            easing: Easing.linear,
            useNativeDriver: true,
          }),
        ),
      ]),
    );
    for (const animation of animations) animation.start();
    return () => {
      for (const animation of animations) animation.stop();
    };
  }, [reduced, pieces]);
  if (reduced) return null;
  const palette = confettiColors(colors);
  return (
    <View {...HIDDEN} pointerEvents="none" style={StyleSheet.absoluteFill}>
      {pieces.map((piece, i) => {
        const translateY = piece.progress.interpolate({
          inputRange: [0, 1],
          outputRange: [-24, height + 24],
        });
        const translateX = piece.progress.interpolate({
          inputRange: [0, 1],
          outputRange: [0, piece.drift],
        });
        const rotate = piece.progress.interpolate({
          inputRange: [0, 1],
          outputRange: [`${piece.turn}deg`, `${piece.turn + 540}deg`],
        });
        return (
          <Animated.View
            key={i}
            style={[
              styles.confetti,
              {
                left: piece.left * width,
                width: piece.w,
                height: piece.h,
                backgroundColor: palette[i % palette.length],
                transform: [{ translateY }, { translateX }, { rotate }],
              },
            ]}
          />
        );
      })}
    </View>
  );
}

type BurstPiece = { dx: number; dy: number; mark: "heart" | "sparkle" | "dot" };

/** いいねで飛び散る粒の向き（Web の BURST と同じ。偶数番はハート、奇数番は光の粒） */
const BURST: readonly BurstPiece[] = Array.from({ length: 8 }, (_, i) => {
  const angle = (i / 8) * Math.PI * 2;
  return {
    dx: Math.round(Math.cos(angle) * 64),
    dy: Math.round(Math.sin(angle) * 40),
    mark: i % 2 === 0 ? "heart" : "dot",
  };
});

/**
 * あなたのAIができたときに、アバターのまわりへ飛ぶ粒（Web の BIRTH_BURST と同じ。真上から回り、
 * 偶数番はきらめき、奇数番は光の粒。設計判断 201）
 */
const BIRTH_BURST: readonly BurstPiece[] = Array.from({ length: 10 }, (_, i) => {
  const angle = (i / 10) * Math.PI * 2 - Math.PI / 2;
  return {
    dx: Math.round(Math.cos(angle) * 92),
    dy: Math.round(Math.sin(angle) * 80),
    mark: i % 2 === 0 ? "sparkle" : "dot",
  };
});

/**
 * いいねで、ハートと光の粒がボタンのまわりへ飛び散る（押すたびに key を変えて描き直す）。
 * kind="birth" は、あなたのAIができたときに、きらめきと光の粒がアバターのまわりへ飛ぶ（設計判断 201）
 */
export function Burst({ kind = "like", delay = 0 }: { kind?: "like" | "birth"; delay?: number }) {
  const colors = useColors();
  const reduced = useReducedMotion();
  const [progress] = useState(() => new Animated.Value(0));
  useEffect(() => {
    if (reduced) return;
    const animation = Animated.timing(progress, {
      toValue: 1,
      duration: 720,
      delay,
      easing: Easing.out(Easing.exp),
      useNativeDriver: true,
    });
    animation.start();
    return () => animation.stop();
  }, [reduced, delay, progress]);
  if (reduced) return null;
  const opacity = progress.interpolate({ inputRange: [0, 1], outputRange: [1, 0] });
  const scale = progress.interpolate({ inputRange: [0, 1], outputRange: [0.3, 1] });
  return (
    <View {...HIDDEN} pointerEvents="none" style={styles.burst}>
      {(kind === "birth" ? BIRTH_BURST : BURST).map((piece, i) => {
        const translateX = progress.interpolate({ inputRange: [0, 1], outputRange: [0, piece.dx] });
        const translateY = progress.interpolate({ inputRange: [0, 1], outputRange: [0, piece.dy] });
        return (
          <Animated.View
            key={i}
            style={[
              styles.burstPiece,
              { opacity, transform: [{ translateX }, { translateY }, { scale }] },
            ]}
          >
            {piece.mark === "heart" ? (
              <HeartIcon color={colors.heart} size={14} filled />
            ) : piece.mark === "sparkle" ? (
              <SparkleIcon color={colors.glow2} size={14} />
            ) : (
              <View style={[styles.burstDot, { backgroundColor: colors.glow1 }]} />
            )}
          </Animated.View>
        );
      })}
    </View>
  );
}

/**
 * 「いま AI どうしが話している」を表す、脈打つ点（Web の LiveDot。設計判断 197）。
 * 飾りなので読み上げない（すぐ隣に文字で書く）。動きを減らす設定では脈打たない
 */
export function LiveDot() {
  const colors = useColors();
  const reduced = useReducedMotion();
  const [progress] = useState(() => new Animated.Value(0));
  useEffect(() => {
    if (reduced) return;
    const animation = Animated.loop(
      Animated.timing(progress, {
        toValue: 1,
        duration: 1000,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true,
      }),
    );
    animation.start();
    return () => animation.stop();
  }, [reduced, progress]);
  const scale = progress.interpolate({ inputRange: [0, 1], outputRange: [1, 2] });
  const opacity = progress.interpolate({ inputRange: [0, 1], outputRange: [0.6, 0] });
  return (
    <View {...HIDDEN} style={styles.liveDot}>
      {reduced ? null : (
        <Animated.View
          style={[
            styles.liveDotCore,
            StyleSheet.absoluteFill,
            { backgroundColor: colors.brand, opacity, transform: [{ scale }] },
          ]}
        />
      )}
      <View style={[styles.liveDotCore, { backgroundColor: colors.brand }]} />
    </View>
  );
}

/** 広がって消える光の輪（ハートのまわり。Web の .ring-wave）。親と同じ大きさで重ねる */
export function RingWave({ color, delay = 0 }: { color: string; delay?: number }) {
  const reduced = useReducedMotion();
  const [progress] = useState(() => new Animated.Value(0));
  useEffect(() => {
    if (reduced) return;
    const animation = Animated.sequence([
      Animated.delay(delay),
      Animated.loop(
        Animated.timing(progress, {
          toValue: 1,
          duration: 1800,
          easing: Easing.out(Easing.exp),
          useNativeDriver: true,
        }),
      ),
    ]);
    animation.start();
    return () => animation.stop();
  }, [reduced, delay, progress]);
  if (reduced) return null;
  const scale = progress.interpolate({ inputRange: [0, 1], outputRange: [1, 2.6] });
  const opacity = progress.interpolate({ inputRange: [0, 1], outputRange: [0.75, 0] });
  return (
    <Animated.View
      {...HIDDEN}
      pointerEvents="none"
      style={[styles.ring, { borderColor: color, opacity, transform: [{ scale }] }]}
    />
  );
}

const styles = StyleSheet.create({
  liveDot: { width: 10, height: 10 },
  liveDotCore: { width: 10, height: 10, borderRadius: 5 },
  orbBox: { alignSelf: "center", alignItems: "center", justifyContent: "center" },
  orbit: {
    position: "absolute",
    borderWidth: 1,
    borderStyle: "dashed",
    opacity: 0.7,
    alignItems: "center",
  },
  orbitDot: {
    position: "absolute",
    top: -4,
    width: 8,
    height: 8,
    borderRadius: 4,
    shadowOpacity: 0.9,
    shadowRadius: 6,
    shadowOffset: { width: 0, height: 0 },
  },
  orbCore: {
    alignItems: "center",
    justifyContent: "center",
    shadowOpacity: 0.55,
    shadowRadius: 18,
    shadowOffset: { width: 0, height: 0 },
  },
  orbShine: {
    position: "absolute",
    borderRadius: 999,
    backgroundColor: "rgba(255, 255, 255, 0.55)",
  },
  confetti: { position: "absolute", top: 0, borderRadius: 2 },
  burst: {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    alignItems: "center",
    justifyContent: "center",
  },
  burstPiece: { position: "absolute" },
  burstDot: { width: 6, height: 6, borderRadius: 3 },
  ring: {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    borderRadius: 999,
    borderWidth: 2,
  },
});
