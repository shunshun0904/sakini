import {
  DAILY_QUESTION_TEXT,
  dailyQuestionNote,
  isEmptyAnswer,
  type AnswerValue,
  type DailyAnswer,
  type DailyQuestionState,
} from "@sakini/shared";
import { useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { font, makeStyles, space } from "@/theme";
import { QuestionInput } from "./question-input";
import { Text } from "./text";
import { Button, Card, Muted, Notice, TextLink } from "./ui";

export type SaveAnswerResult = { ok: true } | { ok: false; message: string };
/** 1問の答えを保存する（空の文字列なら消す） */
export type SaveAnswer = (questionId: string, value: AnswerValue) => Promise<SaveAnswerResult>;

/** 今日の1問（Web の components/daily-question.tsx と同じ。設計判断 241）。反映は毎晩のバッチに任せる */
export function DailyQuestion({
  state,
  onSave,
  onOpenAnswers,
}: {
  state: DailyQuestionState;
  onSave: SaveAnswer;
  onOpenAnswers: () => void;
}) {
  const styles = useStyles();
  const [value, setValue] = useState<AnswerValue | undefined>();
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (state.kind === "finished") return null;

  async function submit() {
    if (state.kind !== "ask") return;
    if (value === undefined || isEmptyAnswer(value)) {
      setError(DAILY_QUESTION_TEXT.empty);
      return;
    }
    setSaving(true);
    setError(null);
    const result = await onSave(state.question.id, value);
    if (result.ok) setSaved(true);
    else setError(result.message);
    setSaving(false);
  }

  return (
    <Card>
      <Text style={styles.title} accessibilityRole="header">
        {DAILY_QUESTION_TEXT.title}
      </Text>
      {saved || state.kind !== "ask" ? (
        <>
          <Text style={styles.answered} accessibilityLiveRegion="polite">
            {DAILY_QUESTION_TEXT.answered}
          </Text>
          <Muted>{DAILY_QUESTION_TEXT.tomorrow}</Muted>
          <TextLink label={DAILY_QUESTION_TEXT.toAnswers} onPress={onOpenAnswers} />
        </>
      ) : (
        <>
          <QuestionInput
            question={state.question}
            value={value}
            serviceArea={[]}
            homePrefecture={null}
            onChange={setValue}
          />
          {error ? <Notice tone="danger">{error}</Notice> : null}
          <Button variant="secondary" onPress={() => void submit()} loading={saving}>
            {DAILY_QUESTION_TEXT.submit}
          </Button>
          <Muted>{dailyQuestionNote(state.question)}</Muted>
        </>
      )}
    </Card>
  );
}

/** 今日の1問のこれまでの答え（あなたのAIの画面）。お相手にも見えるので、本人がいつでも消せる */
export function DailyAnswerList({
  answers,
  onSave,
}: {
  answers: readonly DailyAnswer[];
  onSave: SaveAnswer;
}) {
  const styles = useStyles();
  const [removed, setRemoved] = useState<ReadonlySet<string>>(new Set());
  const [removing, setRemoving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const shown = answers.filter((a) => !removed.has(a.id));
  if (shown.length === 0) return null;

  async function remove(id: string) {
    setRemoving(true);
    setError(null);
    const result = await onSave(id, "");
    if (result.ok) setRemoved((prev) => new Set([...prev, id]));
    else setError(result.message);
    setRemoving(false);
  }

  return (
    <Card>
      <Text style={styles.listTitle} accessibilityRole="header">
        {DAILY_QUESTION_TEXT.listTitle}
      </Text>
      <Muted>{DAILY_QUESTION_TEXT.listNote}</Muted>
      {error ? <Notice tone="danger">{error}</Notice> : null}
      {shown.map((a) => (
        <View key={a.id} style={styles.row}>
          <View style={styles.rowText}>
            <Text style={styles.rowLabel}>{a.label}</Text>
            <Text style={styles.rowAnswer}>{a.answer}</Text>
          </View>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`「${a.label}」の答えを消す`}
            accessibilityState={{ disabled: removing }}
            disabled={removing}
            onPress={() => void remove(a.id)}
            hitSlop={8}
            style={styles.remove}
          >
            <Text style={styles.removeText}>{DAILY_QUESTION_TEXT.remove}</Text>
          </Pressable>
        </View>
      ))}
    </Card>
  );
}

const useStyles = makeStyles((colors) => ({
  title: { color: colors.brandText, fontSize: font.body, fontWeight: "800" },
  answered: { color: colors.ink, fontSize: font.small, fontWeight: "700", lineHeight: 22 },
  listTitle: { color: colors.ink, fontSize: font.body, fontWeight: "800" },
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.md,
    paddingTop: space.sm,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.line,
  },
  rowText: { flex: 1, minWidth: 0 },
  rowLabel: { color: colors.muted, fontSize: 12 },
  rowAnswer: { color: colors.ink, fontSize: font.body, fontWeight: "700" },
  remove: { minHeight: 44, justifyContent: "center", paddingHorizontal: space.sm },
  removeText: { color: colors.muted, fontSize: font.small, textDecorationLine: "underline" },
}));
