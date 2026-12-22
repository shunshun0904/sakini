import { AI_PROMISE_SECTIONS, AI_PROMISE_TEXT } from "@sakini/shared";
import { View } from "react-native";
import { font, makeStyles, space } from "@/theme";
import { Text } from "./text";
import { Card, Muted } from "./ui";

/** あなたのAIの約束の中身（話すこと・話さないこと・決めること・止められること。設計判断 250） */
export function AiPromiseView() {
  const styles = useStyles();
  return (
    <>
      {AI_PROMISE_SECTIONS.map(({ id, title, items }) => (
        <Card key={id}>
          <Text style={styles.title} accessibilityRole="header">
            {title}
          </Text>
          <View style={styles.items}>
            {items.map((item) => (
              <Text key={item} style={styles.item}>
                ・{item}
              </Text>
            ))}
          </View>
        </Card>
      ))}
      <Muted>{AI_PROMISE_TEXT.note}</Muted>
    </>
  );
}

const useStyles = makeStyles((colors) => ({
  title: { color: colors.ink, fontSize: font.lead, fontWeight: "800" },
  items: { gap: space.sm },
  item: { color: colors.ink, fontSize: font.small, lineHeight: 22 },
}));
