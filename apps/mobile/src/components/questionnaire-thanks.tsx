import { aiUnderstanding, questionnaireThanks, type Answers } from "@sakini/shared";
import { View } from "react-native";
import { font, makeStyles, radius, space } from "@/theme";
import { AiOrb } from "./motion";
import { Text } from "./text";

/**
 * 質問票を答え終えたときのお礼（写真の画面の上の帯。Web の onboarding/profile/questionnaire-thanks.tsx と
 * 同じ文言。オーナーの判断 2026-12-03。設計判断 161）。
 * 答えてくれたことを労い、理解度と、残りの手続き（写真→あなたのAIを作る）への励ましを添える
 */
export function QuestionnaireThanks({ answers }: { answers: Answers }) {
  const styles = useStyles();
  const { title, lines } = questionnaireThanks(aiUnderstanding(answers));
  return (
    <View
      accessible
      accessibilityLabel={[title, ...lines].join("")}
      accessibilityLiveRegion="polite"
      style={styles.band}
    >
      <AiOrb size={44} />
      <View style={styles.body}>
        <Text style={styles.title}>{title}</Text>
        {lines.map((line) => (
          <Text key={line} style={styles.line}>
            {line}
          </Text>
        ))}
      </View>
    </View>
  );
}

const useStyles = makeStyles((colors) => ({
  band: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: space.md,
    padding: space.lg,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.glassLine,
    backgroundColor: colors.glass,
  },
  body: { flex: 1, gap: space.xs },
  title: { color: colors.brandStrong, fontSize: font.body, fontWeight: "800" },
  line: { color: colors.ink, fontSize: font.small, lineHeight: 20 },
}));
