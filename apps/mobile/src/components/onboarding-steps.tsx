import { View } from "react-native";
import { makeStyles, space } from "@/theme";
import { Text } from "./text";

const STEPS = [
  { key: "consent", label: "同意" },
  { key: "area", label: "居住地" },
  { key: "age", label: "年齢確認" },
  { key: "profile", label: "質問票" },
  { key: "agent", label: "あなたのAI" },
] as const;

export type OnboardingStepKey = (typeof STEPS)[number]["key"];

/** 登録の手続きの進み具合（Web の components/onboarding-steps.tsx と同じ5段階） */
export function OnboardingSteps({ current }: { current: OnboardingStepKey }) {
  const styles = useStyles();
  const currentIndex = STEPS.findIndex((s) => s.key === current);
  return (
    <View
      style={styles.row}
      accessible
      accessibilityLabel={`登録の手順 ${currentIndex + 1} / ${STEPS.length}：${STEPS[currentIndex]?.label ?? ""}`}
    >
      {STEPS.map((step, index) => {
        const reached = index <= currentIndex;
        return (
          <View key={step.key} style={styles.step}>
            <View style={[styles.bar, reached && styles.barReached]} />
            <Text style={[styles.label, index === currentIndex && styles.labelCurrent]}>
              {step.label}
            </Text>
          </View>
        );
      })}
    </View>
  );
}

const useStyles = makeStyles((colors) => ({
  row: { flexDirection: "row", gap: space.xs },
  step: { flex: 1, alignItems: "center", gap: space.xs },
  bar: { height: 6, alignSelf: "stretch", borderRadius: 3, backgroundColor: colors.line },
  barReached: { backgroundColor: colors.brand },
  label: { color: colors.muted, fontSize: 11 },
  labelCurrent: { color: colors.brandStrong, fontWeight: "700" },
}));
