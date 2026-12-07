import {
  HOW_IT_WORKS_IMAGE_SIZE,
  HOW_IT_WORKS_STEPS,
  HOW_IT_WORKS_TEXT,
  type HowItWorksStepId,
} from "@sakini/shared";
import { LinearGradient } from "expo-linear-gradient";
import { Image, Pressable, StyleSheet, View, type ImageSourcePropType } from "react-native";
import { PhraseText, Text } from "./text";
import { Button, Title } from "./ui";
import { font, makeStyles, palettes, radius, space, useColors } from "@/theme";

/**
 * 「マッチングまでの流れ」の絵（設計判断 221）。Web の src/assets/how-it-works と同じ画像
 * （同じものかは Web の how-it-works.test.ts で確かめている）。名前は @sakini/shared の HOW_IT_WORKS_STEP_IDS
 */
const IMAGES: Record<HowItWorksStepId, ImageSourcePropType> = {
  questions: require("../../assets/how-it-works/questions.webp"),
  "your-ai": require("../../assets/how-it-works/your-ai.webp"),
  "age-check": require("../../assets/how-it-works/age-check.webp"),
  "ai-talk": require("../../assets/how-it-works/ai-talk.webp"),
  match: require("../../assets/how-it-works/match.webp"),
};

/** 入口の小さな絵（AIどうしが話す場面。Sakini らしさがいちばん伝わる絵） */
const TEASER_IMAGE: HowItWorksStepId = "ai-talk";

/** ログインの画面の入口の説明（アプリだけ。Web はトップにそのまま出す） */
export const HOW_IT_WORKS_LINK_NOTE =
  "はじめての方へ。登録から本マッチングまでを、5つの絵で紹介します。";

/** 読み上げない飾り（段をつなぐ線） */
const HIDDEN = {
  accessibilityElementsHidden: true,
  importantForAccessibility: "no-hide-descendants",
} as const;

/**
 * マッチングまでの流れ（5段）。Web のトップの「マッチングまでの流れ」と同じ文言と絵（設計判断 221）。
 * ログインの前に開く画面（app/how-it-works.tsx）に出す。絵の中身は読み上げに渡す（accessibilityLabel）。
 * いちばん下のボタン（onDone）で、登録・ログインの画面へ戻る
 */
export function HowItWorksView({ onDone }: { onDone: () => void }) {
  const colors = useColors();
  const styles = useStyles();
  return (
    <>
      <Title title={HOW_IT_WORKS_TEXT.title} lead={HOW_IT_WORKS_TEXT.lead} />
      <View>
        {HOW_IT_WORKS_STEPS.map((step, index) => (
          <View key={step.id}>
            <View style={styles.card}>
              <View style={styles.frame}>
                <Image
                  source={IMAGES[step.id]}
                  resizeMode="cover"
                  accessible
                  accessibilityRole="image"
                  accessibilityLabel={step.alt}
                  style={styles.image}
                />
              </View>
              <View style={styles.body}>
                <Text style={styles.label}>{step.label}</Text>
                <PhraseText style={styles.title} accessibilityRole="header">
                  {step.title}
                </PhraseText>
                <Text style={styles.text}>{step.body}</Text>
              </View>
            </View>
            {/* 段をつなぐ線（Web の flow-line と同じ、ティールから水色へ） */}
            {index < HOW_IT_WORKS_STEPS.length - 1 ? (
              <LinearGradient
                {...HIDDEN}
                colors={[colors.glow1, colors.glow2]}
                style={styles.line}
              />
            ) : null}
          </View>
        ))}
      </View>
      <Button onPress={onDone}>登録・ログインへ</Button>
    </>
  );
}

/**
 * ログインの画面から「マッチングまでの流れ」を開く入口（設計判断 221）。
 * 小さな絵を添えて、絵で説明する画面だと分かるようにする
 */
export function HowItWorksLink({ onPress }: { onPress: () => void }) {
  const styles = useStyles();
  return (
    <Pressable
      accessibilityRole="link"
      accessibilityLabel={HOW_IT_WORKS_TEXT.link}
      accessibilityHint={HOW_IT_WORKS_LINK_NOTE}
      onPress={onPress}
      style={({ pressed }) => [styles.teaser, pressed && styles.pressed]}
    >
      <Image
        source={IMAGES[TEASER_IMAGE]}
        resizeMode="cover"
        accessible={false}
        importantForAccessibility="no"
        style={styles.thumb}
      />
      <View style={styles.teaserText}>
        <PhraseText labelled style={styles.teaserTitle}>
          {HOW_IT_WORKS_TEXT.link}
        </PhraseText>
        <Text style={styles.teaserNote}>{HOW_IT_WORKS_LINK_NOTE}</Text>
      </View>
      <Text style={styles.chevron}>›</Text>
    </Pressable>
  );
}

const useStyles = makeStyles((colors) => ({
  // Card（components/ui.tsx）と同じ面とふち。絵をふちまで広げるので、角の外は切り落とす
  card: {
    backgroundColor: colors.glass,
    borderColor: colors.glassLine,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: radius.card,
    overflow: "hidden",
  },
  // 縦横の比は枠で決め、絵は枠いっぱいに広げる（photo.tsx と同じ形）。require した画像は元の大きさ
  // （1200×896）が既定の幅と高さになり、高さが残ると Image の aspectRatio が効かず縦長に切り取られるため
  frame: {
    width: "100%",
    aspectRatio: HOW_IT_WORKS_IMAGE_SIZE.width / HOW_IT_WORKS_IMAGE_SIZE.height,
  },
  image: {
    width: "100%",
    height: "100%",
    // ダークモードでは、明るい絵を少しだけ沈める（Web の dark:brightness-90 と同じ考え）
    opacity: colors === palettes.dark ? 0.9 : 1,
  },
  body: { padding: space.lg, gap: space.xs },
  label: { color: colors.brandText, fontSize: 12, fontWeight: "700", letterSpacing: 1 },
  title: { color: colors.ink, fontSize: font.lead, fontWeight: "800", lineHeight: 24 },
  text: { color: colors.muted, fontSize: font.body, lineHeight: 22 },
  line: { alignSelf: "center", width: 2, height: space.xl, borderRadius: 1 },
  teaser: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.md,
    padding: space.md,
    backgroundColor: colors.glass,
    borderColor: colors.glassLine,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: radius.card,
  },
  pressed: { opacity: 0.6 },
  thumb: {
    width: 84,
    height: Math.round((84 * HOW_IT_WORKS_IMAGE_SIZE.height) / HOW_IT_WORKS_IMAGE_SIZE.width),
    borderRadius: radius.md,
    opacity: colors === palettes.dark ? 0.9 : 1,
  },
  teaserText: { flex: 1, gap: space.xs },
  teaserTitle: { color: colors.ink, fontSize: font.body, fontWeight: "700" },
  teaserNote: { color: colors.muted, fontSize: font.small, lineHeight: 19 },
  chevron: { color: colors.muted, fontSize: 22 },
}));
