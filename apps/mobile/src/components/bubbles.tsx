import { BACKDROP_BUBBLE_SPOTS, type BackdropBubbleSpot } from "@sakini/shared";
import { useEffect, useState } from "react";
import {
  Animated,
  Easing,
  Image,
  StyleSheet,
  View,
  useWindowDimensions,
  type ImageSourcePropType,
} from "react-native";
import Svg, { Circle, Defs, RadialGradient, Stop } from "react-native-svg";
import type { BackdropPhoto } from "@/lib/backdrops";
import { useReducedMotion } from "@/lib/reduced-motion";
import { useColors } from "@/theme";

/** 場所と大きさを決めた、幅390の画面 */
const DESIGN_WIDTH = 390;
/** 上下に漂う幅（Web の float と同じ） */
const FLOAT_PX = 8;
/** 写真が替わったときに浮かび出る時間 */
const FADE_MS = 700;

function percent(value: number): `${number}%` {
  return `${value}%`;
}

/**
 * 質問票の背景のシャボン玉（架空の人物の写真を円い玉に入れ、画面の端にゆっくり浮かべる。オーナーの判断。
 * 設計判断 136・173）。場所・大きさ・動きは Web と同じ（@sakini/shared の BACKDROP_BUBBLE_SPOTS）。
 * 写真が足りなければ、写真のない玉にする。端末で「視差効果を減らす」がオンなら動かさない。
 * 飾りなので、触れず、読み上げない
 */
export function Bubbles({ photos }: { photos: readonly BackdropPhoto[] }) {
  const { width } = useWindowDimensions();
  const scale = Math.min(1, width / DESIGN_WIDTH);
  return (
    <View
      pointerEvents="none"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={StyleSheet.absoluteFill}
      testID="screen-backdrop"
    >
      {BACKDROP_BUBBLE_SPOTS.map((spot, index) => {
        const photo = spot.photo === undefined ? undefined : photos[spot.photo];
        return (
          // 写真が替わったら、玉を作り直して浮かび出させる
          <Bubble
            key={`${index}-${photo?.key ?? "empty"}`}
            id={index}
            spot={spot}
            size={Math.round(spot.size * scale)}
            source={photo?.source}
          />
        );
      })}
    </View>
  );
}

function Bubble({
  id,
  spot,
  size,
  source,
}: {
  id: number;
  spot: BackdropBubbleSpot;
  size: number;
  source: ImageSourcePropType | undefined;
}) {
  const colors = useColors();
  const reduced = useReducedMotion();
  const [shown] = useState(() => new Animated.Value(0));
  const [drift] = useState(() => new Animated.Value(0));
  useEffect(() => {
    if (reduced) {
      shown.setValue(1);
      drift.setValue(0);
      return;
    }
    const ease = Easing.inOut(Easing.sin);
    const half = (spot.float * 1000) / 2;
    const fade = Animated.timing(shown, { toValue: 1, duration: FADE_MS, useNativeDriver: true });
    const float = Animated.sequence([
      Animated.delay(spot.delay * 1000),
      Animated.loop(
        Animated.sequence([
          Animated.timing(drift, {
            toValue: 1,
            duration: half,
            easing: ease,
            useNativeDriver: true,
          }),
          Animated.timing(drift, {
            toValue: 0,
            duration: half,
            easing: ease,
            useNativeDriver: true,
          }),
        ]),
      ),
    ]);
    fade.start();
    float.start();
    return () => {
      fade.stop();
      float.stop();
    };
  }, [reduced, shown, drift, spot.float, spot.delay]);
  const translateY = drift.interpolate({ inputRange: [0, 1], outputRange: [0, -FLOAT_PX] });
  const round = { width: size, height: size, borderRadius: size / 2 };
  const r = size / 2;
  const rim = `bubble-rim-${id}`;
  const shine = `bubble-shine-${id}`;
  return (
    <Animated.View
      testID={source ? "backdrop-bubble-photo" : "backdrop-bubble"}
      style={[
        styles.bubble,
        round,
        spot.left === undefined
          ? { right: percent(spot.right ?? 0) }
          : { left: percent(spot.left) },
        {
          top: percent(spot.top),
          backgroundColor: source ? undefined : colors.bubbleFill,
          boxShadow: colors.bubbleShadow,
          opacity: shown,
          transform: [{ translateY }],
        },
      ]}
    >
      {source ? <Image source={source} resizeMode="cover" style={round} /> : null}
      {/* 虹色のふちと、光る点と、白いふち（Web の globals.css の .question-bubble と同じ形） */}
      <Svg width={size} height={size} style={StyleSheet.absoluteFill}>
        <Defs>
          <RadialGradient id={rim} cx="50%" cy="50%" r="50%">
            <Stop offset="0.8" stopColor={colors.glow1} stopOpacity={0} />
            <Stop offset="0.9" stopColor={colors.glow1} stopOpacity={0.22} />
            <Stop offset="0.95" stopColor={colors.glow3} stopOpacity={0.28} />
            <Stop offset="0.985" stopColor={colors.glow2} stopOpacity={0.32} />
            <Stop offset="1" stopColor={colors.white} stopOpacity={0.6} />
          </RadialGradient>
          <RadialGradient id={shine} cx="30%" cy="24%" r="21%">
            <Stop offset="0" stopColor={colors.white} stopOpacity={0.85} />
            <Stop offset="0.35" stopColor={colors.white} stopOpacity={0.85} />
            <Stop offset="1" stopColor={colors.white} stopOpacity={0} />
          </RadialGradient>
        </Defs>
        <Circle cx={r} cy={r} r={r} fill={`url(#${rim})`} />
        <Circle cx={r} cy={r} r={r} fill={`url(#${shine})`} />
        <Circle
          cx={r}
          cy={r}
          r={r - 0.75}
          fill="none"
          stroke={colors.bubbleEdge}
          strokeWidth={1.5}
        />
      </Svg>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  bubble: { position: "absolute" },
});
