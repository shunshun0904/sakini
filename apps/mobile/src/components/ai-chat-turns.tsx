import { StyleSheet, View } from "react-native";
import { AI_CHAT_TEXT, type AiChatTurn, type AiReportRequest } from "@sakini/shared";
import { font, makeStyles, radius, space } from "@/theme";
import { AiReportAction } from "./ai-report";
import { Text } from "./text";

/**
 * AIとの会話（設計判断 190）の質問と返事（Web の components/ai-chat-turns.tsx と同じ）。吹き出しは AIどうしの会話
 * （ConversationLog）と同じ見た目で、自分の側を右に出す（話す人は自分の質問、持ち主は自分の AI の返事が右）。
 * 返事ごとに「この返事を報告する」を置く（AI が作った内容の報告。設計判断 74）。
 * 返事を作っている間は「返事を作っています…」を出す
 */
export function AiChatTurnList({
  turns,
  questionLabel,
  answerLabel,
  mine,
  label,
  onReport,
}: {
  turns: readonly AiChatTurn[];
  questionLabel: string;
  answerLabel: string;
  /** 右に出す自分の側 */
  mine: "question" | "answer";
  /** 一覧の名前（読み上げ） */
  label: string;
  /** AI の返事の報告 */
  onReport: (request: AiReportRequest) => Promise<void>;
}) {
  const styles = useStyles();
  const answerRight = mine === "answer";
  return (
    <View style={styles.list} accessibilityRole="list" accessibilityLabel={label}>
      {turns.map((turn) => (
        <View key={turn.id} style={styles.turn}>
          <Bubble right={!answerRight} label={questionLabel} text={turn.question} />
          {turn.answer !== null ? (
            <>
              <Bubble right={answerRight} label={answerLabel} text={turn.answer} />
              <AiReportAction
                target={{ source: "ai_chat", turnId: turn.id }}
                label={AI_CHAT_TEXT.reportAnswer}
                align={answerRight ? "right" : "left"}
                onSubmit={onReport}
              />
            </>
          ) : (
            <Bubble right={answerRight} label={answerLabel} text={AI_CHAT_TEXT.replying} pending />
          )}
        </View>
      ))}
    </View>
  );
}

function Bubble({
  right,
  label,
  text,
  pending = false,
}: {
  right: boolean;
  label: string;
  text: string;
  pending?: boolean;
}) {
  const styles = useStyles();
  return (
    <View style={[styles.item, right ? styles.right : styles.left]}>
      <Text style={[styles.speaker, right && styles.speakerRight]}>{label}</Text>
      <Text
        style={[
          styles.bubble,
          right ? styles.bubbleMine : styles.bubbleTheirs,
          pending && styles.pending,
        ]}
      >
        {text}
      </Text>
    </View>
  );
}

const useStyles = makeStyles((colors) => ({
  list: { gap: space.lg },
  turn: { gap: space.md },
  item: { maxWidth: "85%", gap: space.xs },
  left: { alignSelf: "flex-start" },
  right: { alignSelf: "flex-end" },
  speaker: { color: colors.muted, fontSize: 12 },
  speakerRight: { textAlign: "right" },
  bubble: {
    fontSize: font.small,
    lineHeight: 21,
    color: colors.ink,
    borderRadius: radius.lg,
    paddingHorizontal: space.lg,
    paddingVertical: space.sm,
    overflow: "hidden",
  },
  bubbleMine: { backgroundColor: colors.brandSoft },
  bubbleTheirs: {
    backgroundColor: colors.surface,
    borderColor: colors.line,
    borderWidth: StyleSheet.hairlineWidth,
  },
  pending: { color: colors.muted },
}));
