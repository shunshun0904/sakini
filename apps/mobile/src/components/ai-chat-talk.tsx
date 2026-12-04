import { useCallback, useEffect, useState } from "react";
import { AccessibilityInfo, Keyboard, Pressable, View } from "react-native";
import { ApiError } from "@sakini/api-client";
import {
  AI_CHAT_PENDING_MS,
  AI_CHAT_QUESTION_MAX,
  AI_CHAT_TEXT,
  aiChatLimitText,
  aiChatTurnsLeft,
  type AiChatEnjoyedResponse,
  type AiChatResponse,
  type AiChatSendResponse,
  type AiReportRequest,
} from "@sakini/shared";
import { font, makeStyles, radius, space, useColors } from "@/theme";
import { AiChatTurnList } from "./ai-chat-turns";
import { SparkleIcon } from "./icons";
import { Button, Card, Notice, TextField } from "./ui";
import { Text } from "./text";

/** 返事を作っている質問があるとき、会話を読み直す間隔（ミリ秒。Web と同じ） */
export const AI_CHAT_POLL_MS = 4000;

/** AIとの会話の操作（画面が API とつなぐ。読み直しの間隔が延びないよう、画面で useMemo して渡す） */
export type AiChatActions = {
  /** 会話と今日の回数を読み直す */
  reload: () => Promise<AiChatResponse>;
  /** 質問を送り、返事を受け取る（返事ができるまで数秒かかる） */
  send: (question: string) => Promise<AiChatSendResponse>;
  /** 「楽しかった」を切り替える */
  setEnjoyed: (enjoyed: boolean) => Promise<AiChatEnjoyedResponse>;
};

/**
 * AIとの会話（設計判断 190）の話す欄（Web の proposals/[id]/ai-chat-talk.tsx と同じ文言と流れ）。
 * 自分宛ての提案のお相手の AI に、いいね・見送るを決める前に質問する。会話はお相手も読めることを、送る前に伝える。
 * 送ると返事ができるまで「返事を作っています…」を出す（API が返事まで返す）。開いたときに返事を作っている質問
 * （Web で送ったなど）があれば、返事が届くまで読み直す
 */
export function AiChatTalk({
  counterpartName,
  initial,
  actions,
  onReport,
}: {
  counterpartName: string;
  initial: AiChatResponse["talk"];
  actions: AiChatActions;
  /** AI の返事の報告 */
  onReport: (request: AiReportRequest) => Promise<void>;
}) {
  const colors = useColors();
  const styles = useStyles();
  const [turns, setTurns] = useState(initial.turns);
  const [usage, setUsage] = useState(initial.usage);
  const [available, setAvailable] = useState(initial.available);
  const [enjoyed, setEnjoyed] = useState(initial.enjoyed);
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const [savingEnjoyed, setSavingEnjoyed] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const turnsLeft = aiChatTurnsLeft(usage);
  const limitText = aiChatLimitText(usage);
  const answered = turns.some((turn) => turn.answer !== null);
  const waiting = !sending && turns.some((turn) => turn.answer === null);

  const reload = useCallback(async () => {
    try {
      const { talk } = await actions.reload();
      setTurns(talk.turns);
      setUsage(talk.usage);
      setAvailable(talk.available);
      setEnjoyed(talk.enjoyed);
    } catch {
      // 読み直せなくても、いまの表示のままにする（次の読み直しか、送るときに分かる）
    }
  }, [actions]);

  // 返事を作っている質問は、3分を過ぎると API が返さなくなるので、それまで読み直せば止まる
  useEffect(() => {
    if (!waiting) return;
    const startedAt = Date.now();
    const timer = setInterval(() => {
      if (Date.now() - startedAt > AI_CHAT_PENDING_MS + AI_CHAT_POLL_MS) {
        clearInterval(timer);
        return;
      }
      void reload();
    }, AI_CHAT_POLL_MS);
    return () => clearInterval(timer);
  }, [waiting, reload]);

  async function send() {
    const question = text.trim();
    if (!question || sending) return;
    // 返事が見えるように、キーボードを閉じる
    Keyboard.dismiss();
    setSending(true);
    setError(null);
    // 返事ができるまで、送った質問と「返事を作っています…」を先に出す（仮の番号は負の数）
    const tempId = -Date.now();
    setTurns((current) => [
      ...current,
      {
        id: tempId,
        question,
        answer: null,
        createdAt: new Date().toISOString(),
        answeredAt: null,
      },
    ]);
    setText("");
    try {
      const result = await actions.send(question);
      setTurns((current) => current.map((turn) => (turn.id === tempId ? result.turn : turn)));
      setUsage(result.usage);
      // 画面の読み上げを使う人に、届いた返事を読み上げる
      if (result.turn.answer !== null) {
        AccessibilityInfo.announceForAccessibility(
          `${AI_CHAT_TEXT.counterpartAi(counterpartName)}：${result.turn.answer}`,
        );
      }
    } catch (e) {
      setTurns((current) => current.filter((turn) => turn.id !== tempId));
      setText(question);
      setError(e instanceof ApiError ? e.message : AI_CHAT_TEXT.sendFailed);
      if (e instanceof ApiError) {
        if (e.code === "precondition_failed") setAvailable(false);
        // 回数や人数の上限・前の質問の返事を作っている：いまの回数と会話を読み直す
        else if (e.code === "rate_limited" || e.code === "conflict") void reload();
      }
    } finally {
      setSending(false);
    }
  }

  async function toggleEnjoyed() {
    const next = !enjoyed;
    setSavingEnjoyed(true);
    setError(null);
    setEnjoyed(next);
    try {
      const result = await actions.setEnjoyed(next);
      setEnjoyed(result.enjoyed);
    } catch (e) {
      setEnjoyed(!next);
      setError(e instanceof ApiError ? e.message : AI_CHAT_TEXT.sendFailed);
    } finally {
      setSavingEnjoyed(false);
    }
  }

  return (
    <Card>
      <View style={styles.titleRow}>
        <SparkleIcon color={colors.brandStrong} size={18} />
        <Text style={styles.title} accessibilityRole="header">
          {AI_CHAT_TEXT.title(counterpartName)}
        </Text>
      </View>
      <Text style={styles.body}>{AI_CHAT_TEXT.lead(counterpartName)}</Text>
      <View style={styles.noticeBox}>
        <Text style={styles.noticeText}>{AI_CHAT_TEXT.notice(counterpartName)}</Text>
      </View>

      {turns.length > 0 ? (
        <AiChatTurnList
          turns={turns}
          questionLabel={AI_CHAT_TEXT.you}
          answerLabel={AI_CHAT_TEXT.counterpartAi(counterpartName)}
          mine="question"
          label={AI_CHAT_TEXT.title(counterpartName)}
          onReport={onReport}
        />
      ) : null}

      {answered ? (
        <View style={styles.enjoyedRow}>
          <Pressable
            accessibilityRole="togglebutton"
            accessibilityState={{ checked: enjoyed, disabled: savingEnjoyed }}
            accessibilityHint={AI_CHAT_TEXT.enjoyedHelp}
            disabled={savingEnjoyed}
            onPress={() => void toggleEnjoyed()}
            style={({ pressed }) => [
              styles.enjoyed,
              enjoyed && styles.enjoyedOn,
              (pressed || savingEnjoyed) && styles.dimmed,
            ]}
          >
            <SparkleIcon color={enjoyed ? colors.white : colors.brandText} size={15} />
            <Text style={[styles.enjoyedLabel, enjoyed && styles.enjoyedLabelOn]}>
              {AI_CHAT_TEXT.enjoyed}
            </Text>
          </Pressable>
          <Text style={[styles.help, styles.flex]}>{AI_CHAT_TEXT.enjoyedHelp}</Text>
        </View>
      ) : null}

      {available ? (
        <View style={styles.form}>
          <TextField
            label={AI_CHAT_TEXT.questionLabel}
            value={text}
            onChangeText={setText}
            maxLength={AI_CHAT_QUESTION_MAX}
            multiline
            placeholder={AI_CHAT_TEXT.placeholder}
            editable={turnsLeft > 0}
            accessibilityHint={AI_CHAT_TEXT.notice(counterpartName)}
          />
          <View style={styles.meta}>
            <Text style={[styles.help, styles.flex]}>
              {limitText ?? AI_CHAT_TEXT.turnsLeft(turnsLeft)}
            </Text>
            <Text style={styles.help}>{`${text.length}/${AI_CHAT_QUESTION_MAX}`}</Text>
          </View>
          <Button
            loading={sending}
            disabled={turnsLeft === 0 || text.trim() === ""}
            onPress={() => void send()}
          >
            {AI_CHAT_TEXT.send}
          </Button>
        </View>
      ) : null}

      {error ? <Notice tone="danger">{error}</Notice> : null}

      {available && answered ? (
        <Text style={styles.continue}>{AI_CHAT_TEXT.continueWithPerson(counterpartName)}</Text>
      ) : null}
    </Card>
  );
}

const useStyles = makeStyles((colors) => ({
  titleRow: { flexDirection: "row", alignItems: "center", gap: 6 },
  title: { flex: 1, color: colors.brandStrong, fontSize: font.body, fontWeight: "800" },
  body: { color: colors.ink, fontSize: font.small, lineHeight: 21 },
  noticeBox: {
    borderColor: colors.line,
    borderWidth: 1,
    borderRadius: radius.md,
    backgroundColor: colors.surface,
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
  },
  noticeText: { color: colors.ink, fontSize: 12, lineHeight: 18 },
  enjoyedRow: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: space.sm },
  enjoyed: {
    minHeight: 40,
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    borderColor: colors.line,
    borderWidth: 1,
    borderRadius: radius.pill,
    backgroundColor: colors.surface,
    paddingHorizontal: space.lg,
  },
  enjoyedOn: { borderColor: colors.brand, backgroundColor: colors.brand },
  enjoyedLabel: { color: colors.ink, fontSize: font.small, fontWeight: "700" },
  enjoyedLabelOn: { color: colors.white },
  dimmed: { opacity: 0.6 },
  form: { gap: space.sm },
  meta: { flexDirection: "row", alignItems: "flex-start", gap: space.md },
  help: { color: colors.muted, fontSize: 12, lineHeight: 18 },
  flex: { flex: 1 },
  continue: { color: colors.brandStrong, fontSize: font.small, fontWeight: "700", lineHeight: 21 },
}));
