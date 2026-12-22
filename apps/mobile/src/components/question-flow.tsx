import {
  BACKDROP_NOTE,
  QUESTIONNAIRE,
  QUESTION_FLOW,
  QUESTION_HELP,
  SELF_INTRO_DRAFT_HINT,
  advancesOnSelect,
  aiUnderstanding,
  answerSchema,
  backdropNames,
  flowProgress,
  flowReaction,
  flowRemainingText,
  isEmptyAnswer,
  matchingCountText,
  selfIntroDraft,
  type AnswerValue,
  type Answers,
  type FlowReaction,
  type Question,
} from "@sakini/shared";
import { useEffect, useRef, useState } from "react";
import { View } from "react-native";
import { useAnalytics } from "@/lib/analytics";
import { backdropPhotos } from "@/lib/backdrops";
import { font, makeStyles, radius, space } from "@/theme";
import { HelpLink } from "./help-link";
import { AiOrb } from "./motion";
import { QuestionInput } from "./question-input";
import { Button, Card, Muted, Notice, useScreenBackdrop, useScrollToTop } from "./ui";
import { Text } from "./text";

/** 保存した結果（next は、サーバーが返した次の画面） */
export type SaveResult =
  { ok: true; next: string } | { ok: false; message: string; fieldErrors?: Record<string, string> };

/** 選んでから次へ進むまでの間（選んだものが見えるように。Web と同じ） */
const ADVANCE_DELAY_MS = 350;
/** 条件に合う人数を聞く段（希望条件を答え終えた、価値観の段から） */
const COUNT_FROM_STEP = 2;

/** 1問分を画面で確かめる（サーバーでも同じスキーマで確かめる） */
function validate(question: Question, value: AnswerValue | undefined): string | null {
  if (isEmptyAnswer(value)) return question.required ? "回答してください" : null;
  const result = answerSchema(question).safeParse(value);
  return result.success ? null : (result.error.issues[0]?.message ?? "回答を確認してください");
}

/** 空のまま進んだ任意の設問は、空を送って消す（前に答えていた分も消える） */
function emptyFor(question: Question): AnswerValue {
  return question.type === "text" ? "" : [];
}

/**
 * 初めて答える人の質問票：1問ずつ進め、答えるたびに保存する（閉じても続きから。Web の
 * onboarding/profile/question-flow.tsx と同じ流れと文言。設計判断 136）。
 * 選ぶ設問は選ぶと次へ進む。答えると「あなたのAI」がひとこと返し、理解度が上がる。
 * 段（基本情報・希望条件・価値観）を答え終えたら、あなたのAIが励ます（設計判断 161）。
 * 自己紹介は、それまでの答えから下書きを作れる。希望条件を答え終えたら、条件に合う人数を出す（10人以上のとき）。
 * 背景には、お相手に希望する性別の架空の人物の写真（ぼかした画像）を敷く
 */
export function QuestionFlow({
  answers,
  flowIndex,
  serviceArea,
  homePrefecture,
  onAnswer,
  onMove,
  onSave,
  onCountMatches,
  onFinished,
}: {
  answers: Answers;
  /** 全体での位置（QUESTION_FLOW の添字） */
  flowIndex: number;
  serviceArea: readonly string[];
  homePrefecture: string | null;
  onAnswer: (id: string, value: AnswerValue) => void;
  onMove: (flowIndex: number) => void;
  /** 1問分の回答を保存する */
  onSave: (answers: Record<string, unknown>) => Promise<SaveResult>;
  /** 保存した条件に合う人数（少なければ null） */
  onCountMatches: () => Promise<number | null>;
  /** 最後の設問を保存したら、サーバーが返した次の画面を渡す */
  onFinished: (next: string) => void;
}) {
  const styles = useStyles();
  const analytics = useAnalytics();
  const scrollToTop = useScrollToTop();
  const current = QUESTION_FLOW[flowIndex];
  const [error, setError] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [reaction, setReaction] = useState<FlowReaction | null>(null);
  const [count, setCount] = useState<number | null>(null);
  const [drafted, setDrafted] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const busy = useRef(false);
  const countAsked = useRef(false);
  const stepIndex = current?.stepIndex ?? 0;
  // 背景のシャボン玉の写真（4問ごとに次の組に替える。設計判断 173）
  const backdrop = backdropPhotos(backdropNames(answers, flowIndex));
  useScreenBackdrop(backdrop);

  // 希望条件を答え終えたら、保存した条件に合う人数を1回だけ聞く（少なければ出さない）
  useEffect(() => {
    if (stepIndex < COUNT_FROM_STEP || countAsked.current) return;
    countAsked.current = true;
    onCountMatches()
      .then(setCount)
      .catch(() => undefined);
  }, [stepIndex, onCountMatches]);

  useEffect(() => {
    if (!current || !analytics) return;
    analytics
      .logQuestionnaireQuestion(current.number, QUESTIONNAIRE[current.stepIndex]?.id ?? "")
      .catch(() => undefined);
  }, [analytics, current]);

  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    [],
  );

  if (!current) return null;
  const { question } = current;
  const step = QUESTIONNAIRE[current.stepIndex];
  const progress = flowProgress(flowIndex);
  const understanding = aiUnderstanding(answers);
  const last = flowIndex === QUESTION_FLOW.length - 1;
  const countText = stepIndex >= COUNT_FROM_STEP ? matchingCountText(count) : null;
  const draft = question.id === "self_intro" ? selfIntroDraft(answers) : null;

  async function next(value: AnswerValue | undefined) {
    // 選んだあとの自動の「次へ」が残っていれば取り消す（「次へ」も押したとき、二重に進まないように）
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    if (busy.current) return;
    const problem = validate(question, value);
    setError(problem);
    setFormError(null);
    if (problem) return;
    busy.current = true;
    setSaving(true);
    const result = await onSave({
      [question.id]: value === undefined || isEmptyAnswer(value) ? emptyFor(question) : value,
    });
    busy.current = false;
    setSaving(false);
    if (!result.ok) {
      setFormError(result.message);
      const detail = result.fieldErrors?.[question.id];
      if (detail) setError(detail);
      return;
    }
    setReaction(flowReaction(flowIndex, value));
    setDrafted(false);
    if (last) {
      onFinished(result.next);
    } else {
      onMove(flowIndex + 1);
      scrollToTop();
    }
  }

  function change(value: AnswerValue) {
    onAnswer(question.id, value);
    setError(null);
    if (timer.current) clearTimeout(timer.current);
    if (advancesOnSelect(question)) {
      timer.current = setTimeout(() => void next(value), ADVANCE_DELAY_MS);
    }
  }

  function back() {
    if (timer.current) clearTimeout(timer.current);
    setError(null);
    setFormError(null);
    setReaction(null);
    onMove(flowIndex - 1);
    scrollToTop();
  }

  return (
    <View style={styles.stack}>
      <View style={styles.progressBlock}>
        <View style={styles.progressRow}>
          <Text style={styles.progressTitle}>
            {step?.title}・{progress.number} / {progress.total}
          </Text>
          <Text style={styles.progressLeft}>{flowRemainingText(flowIndex)}</Text>
        </View>
        <View
          accessible
          accessibilityRole="progressbar"
          accessibilityLabel="質問の進み具合"
          accessibilityValue={{ min: 0, max: progress.total, now: progress.number }}
          style={styles.track}
        >
          <View style={[styles.bar, { width: `${(progress.number / progress.total) * 100}%` }]} />
        </View>
      </View>

      <View accessibilityLabel="あなたのAI" style={styles.ai}>
        <AiOrb size={44} />
        <View style={styles.aiText}>
          <Text style={styles.aiLabel}>
            あなたのAIの理解度 <Text style={styles.aiValue}>{understanding}%</Text>
          </Text>
          <Text
            style={[styles.aiReaction, reaction?.cheer ? styles.aiCheer : null]}
            accessibilityLiveRegion="polite"
          >
            {reaction?.text ?? "答えるほど、あなたらしく話します。"}
          </Text>
        </View>
      </View>

      {countText ? (
        <View style={styles.count}>
          <Text style={styles.countText}>{countText}</Text>
        </View>
      ) : null}

      <Card>
        <View style={styles.question}>
          <QuestionInput
            key={question.id}
            question={question}
            value={answers[question.id]}
            error={error ?? undefined}
            serviceArea={serviceArea}
            homePrefecture={homePrefecture}
            onChange={change}
          />
          {QUESTION_HELP[question.id] ? (
            <HelpLink to={QUESTION_HELP[question.id]!} label={question.label} />
          ) : null}
          {draft && isEmptyAnswer(answers.self_intro) ? (
            <Button
              variant="secondary"
              onPress={() => {
                onAnswer("self_intro", draft);
                setDrafted(true);
              }}
            >
              答えから下書きを作る
            </Button>
          ) : null}
          {drafted ? <Muted>{SELF_INTRO_DRAFT_HINT}</Muted> : null}
        </View>
      </Card>

      {formError ? <Notice tone="danger">{formError}</Notice> : null}
      <Button onPress={() => void next(answers[question.id])} loading={saving}>
        {last ? "保存して写真へ" : "次へ"}
      </Button>
      {flowIndex > 0 ? (
        <Button variant="text" onPress={back} disabled={saving}>
          戻る
        </Button>
      ) : null}

      {backdrop.length > 0 ? <Text style={styles.note}>{BACKDROP_NOTE}</Text> : null}
    </View>
  );
}

const useStyles = makeStyles((colors) => ({
  stack: { gap: space.lg },
  progressBlock: { gap: space.sm },
  progressRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "baseline",
    gap: space.md,
  },
  progressTitle: { color: colors.brandStrong, fontSize: font.small, fontWeight: "700", flex: 1 },
  progressLeft: { color: colors.muted, fontSize: font.small },
  track: { height: 6, borderRadius: radius.pill, backgroundColor: colors.line, overflow: "hidden" },
  bar: { height: "100%", borderRadius: radius.pill, backgroundColor: colors.brand },
  ai: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.md,
    padding: space.md,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.glassLine,
    backgroundColor: colors.glass,
  },
  aiText: { flex: 1, gap: space.xs },
  aiLabel: { color: colors.muted, fontSize: 12, fontWeight: "700" },
  aiValue: { color: colors.brandStrong },
  aiReaction: { color: colors.ink, fontSize: font.small, lineHeight: 20 },
  // 段の終わりの励まし（設計判断 161）
  aiCheer: { color: colors.brandStrong, fontWeight: "700" },
  count: {
    paddingHorizontal: space.lg,
    paddingVertical: space.md,
    borderRadius: radius.lg,
    backgroundColor: colors.brandSoft,
  },
  countText: { color: colors.brandStrong, fontSize: font.small, fontWeight: "700" },
  question: { gap: space.lg },
  note: { color: colors.muted, fontSize: 12, textAlign: "center" },
}));
