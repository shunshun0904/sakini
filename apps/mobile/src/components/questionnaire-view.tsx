import {
  AGENT_LIMIT_TEXT,
  PATHS,
  QUESTIONNAIRE,
  QUESTIONNAIRE_INTRO,
  RICH_PHOTO_COUNT,
  answerSchema,
  isEmptyAnswer,
  partnerAreaFor,
  questionnaireSizeText,
  resumeFlowIndex,
  type AnswerValue,
  type Answers,
} from "@sakini/shared";
import { useState } from "react";
import { View } from "react-native";
import type { PickResult } from "@/lib/images";
import type { OwnPhoto, PhotoResult } from "@/lib/profile";
import { font, makeStyles, space } from "@/theme";
import { OnboardingSteps } from "./onboarding-steps";
import { PhotoManager } from "./photo-manager";
import { QuestionFlow, type SaveResult } from "./question-flow";
import { QuestionInput } from "./question-input";
import { QuestionnaireThanks } from "./questionnaire-thanks";
import { Button, Card, Muted, Notice, Title, useScrollToTop } from "./ui";
import { Text } from "./text";

const PHOTO_STEP = QUESTIONNAIRE.length;
const TOTAL_STEPS = QUESTIONNAIRE.length + 1;
const PARTNER_AREA_ID = "partner_prefectures";

/** 途中から始める：写真の段（"photos"）か、設問の id（その設問がある段から） */
export function startStepIndex(start: string | undefined): number {
  if (start === "photos") return PHOTO_STEP;
  const questionId = start === "partner-area" ? PARTNER_AREA_ID : start;
  const index = questionId
    ? QUESTIONNAIRE.findIndex((s) => s.questions.some((q) => q.id === questionId))
    : -1;
  return Math.max(0, index);
}

export type { SaveResult };

/**
 * 質問票（Web の onboarding/profile/questionnaire-wizard.tsx と同じ流れと文言）。
 * 初めて答えるときは1問ずつ進め（QuestionFlow。設計判断 136）、登録のあとの直しは段ごとに保存して進む。
 * 最後に写真。直したときは、あなたのAIに反映する
 */
export function QuestionnaireView({
  initialAnswers,
  serviceArea,
  homePrefecture,
  alreadyCompleted,
  start,
  photos,
  onSave,
  onCountMatches,
  onPickPhoto,
  onUploadPhoto,
  onMakeFirstPhoto,
  onRemovePhoto,
  onOpenSettings,
  onFinish,
}: {
  initialAnswers: Answers;
  serviceArea: readonly string[];
  homePrefecture: string | null;
  alreadyCompleted: boolean;
  start?: string;
  photos: OwnPhoto[];
  /** 回答を保存する（直すときは1段分、初めて答えるときは1問分） */
  onSave: (answers: Record<string, unknown>) => Promise<SaveResult>;
  /** 保存した条件に合う人数（少なければ null。初めて答えるときに出す） */
  onCountMatches: () => Promise<number | null>;
  onPickPhoto: (source: "camera" | "library") => Promise<PickResult>;
  onUploadPhoto: (uri: string, photos: readonly OwnPhoto[]) => Promise<PhotoResult>;
  onMakeFirstPhoto: (photo: OwnPhoto) => Promise<boolean>;
  onRemovePhoto: (photo: OwnPhoto) => Promise<boolean>;
  onOpenSettings: () => void;
  /** 写真の段を終えたとき（next は最後に保存したときの「次の画面」） */
  onFinish: (next: string) => Promise<void>;
}) {
  const styles = useStyles();
  const scrollToTop = useScrollToTop();
  const [stepIndex, setStepIndex] = useState(() => startStepIndex(start));
  const [usablePhotos, setUsablePhotos] = useState(
    photos.filter((p) => p.reviewStatus !== "rejected").length,
  );
  // お相手の居住地を初めて答えるときは、住んでいる都道府県と、となりの都道府県を選んだ状態から始める
  const [answers, setAnswers] = useState<Answers>(() =>
    initialAnswers[PARTNER_AREA_ID] === undefined && homePrefecture
      ? {
          ...initialAnswers,
          [PARTNER_AREA_ID]: partnerAreaFor("nearby", homePrefecture, serviceArea),
        }
      : initialAnswers,
  );
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [finishing, setFinishing] = useState(false);
  const [nextPath, setNextPath] = useState<string>(PATHS.agent);
  // 1問ずつの質問を答え終えて写真へ来たら、上にお礼を出す（設計判断 161）
  const [thanked, setThanked] = useState(false);
  // 初めて答えるときは1問ずつ進め、閉じても答えたところの次から始める（設計判断 136）
  const guided = !alreadyCompleted;
  const [flowIndex, setFlowIndex] = useState(() => resumeFlowIndex(initialAnswers));

  const step = QUESTIONNAIRE[stepIndex];

  function goTo(index: number) {
    setStepIndex(index);
    setFormError(null);
    scrollToTop();
  }

  function setAnswer(id: string, value: AnswerValue) {
    setAnswers((prev) => ({ ...prev, [id]: value }));
    setErrors((prev) => {
      if (!(id in prev)) return prev;
      const rest = { ...prev };
      delete rest[id];
      return rest;
    });
  }

  /** 画面で確かめる（サーバーでも同じスキーマで確かめる） */
  function validateStep(): Record<string, string> {
    const found: Record<string, string> = {};
    if (!step) return found;
    for (const question of step.questions) {
      const value = answers[question.id];
      if (isEmptyAnswer(value)) {
        if (question.required) found[question.id] = "回答してください";
        continue;
      }
      const result = answerSchema(question).safeParse(value);
      if (!result.success) {
        found[question.id] = result.error.issues[0]?.message ?? "回答を確認してください";
      }
    }
    return found;
  }

  async function saveAndNext() {
    if (!step) return;
    const stepErrors = validateStep();
    setErrors(stepErrors);
    setFormError(null);
    if (Object.keys(stepErrors).length > 0) {
      setFormError("未回答や入力の誤りがあります。");
      return;
    }
    const payload: Record<string, unknown> = {};
    for (const question of step.questions) {
      payload[question.id] = answers[question.id] ?? (question.type === "text" ? "" : []);
    }
    setSaving(true);
    const result = await onSave(payload);
    setSaving(false);
    if (result.ok) {
      setNextPath(result.next);
      goTo(stepIndex + 1);
    } else {
      setFormError(result.message);
      if (result.fieldErrors) setErrors(result.fieldErrors);
    }
  }

  async function finish() {
    setFinishing(true);
    await onFinish(nextPath);
    setFinishing(false);
  }

  return (
    <View style={styles.stack}>
      {alreadyCompleted ? null : <OnboardingSteps current="profile" />}
      <Title
        title={alreadyCompleted ? "質問票の編集" : "プロフィール質問票"}
        lead={alreadyCompleted ? QUESTIONNAIRE_INTRO.editLead : QUESTIONNAIRE_INTRO.resume}
      />
      {guided && stepIndex !== PHOTO_STEP ? (
        <>
          {flowIndex === 0 ? <Intro /> : null}
          <QuestionFlow
            answers={answers}
            flowIndex={flowIndex}
            serviceArea={serviceArea}
            homePrefecture={homePrefecture}
            onAnswer={setAnswer}
            onMove={setFlowIndex}
            onSave={onSave}
            onCountMatches={onCountMatches}
            onFinished={(next) => {
              setNextPath(next);
              setThanked(true);
              goTo(PHOTO_STEP);
            }}
          />
        </>
      ) : (
        <>
          {/* 写真の画面のいちばん上（段の数と見出しは離さない） */}
          {thanked && stepIndex === PHOTO_STEP ? <QuestionnaireThanks answers={answers} /> : null}
          <Text style={styles.progress}>
            {Math.min(stepIndex + 1, TOTAL_STEPS)} / {TOTAL_STEPS}
          </Text>
        </>
      )}

      {step && !guided ? (
        <>
          <View style={styles.header}>
            <Text style={styles.stepTitle} accessibilityRole="header">
              {step.title}
            </Text>
            <Muted>{step.description}</Muted>
          </View>
          <View style={styles.questions}>
            {step.questions.map((question) => (
              <QuestionInput
                key={question.id}
                question={question}
                value={answers[question.id]}
                error={errors[question.id]}
                serviceArea={serviceArea}
                homePrefecture={homePrefecture}
                onChange={(value) => setAnswer(question.id, value)}
              />
            ))}
          </View>
          {formError ? <Notice tone="danger">{formError}</Notice> : null}
          <Button onPress={() => void saveAndNext()} loading={saving}>
            {stepIndex === QUESTIONNAIRE.length - 1 ? "保存して写真へ" : "保存して次へ"}
          </Button>
          {stepIndex > 0 ? (
            <Button variant="text" onPress={() => goTo(stepIndex - 1)}>
              戻る
            </Button>
          ) : null}
        </>
      ) : null}

      {stepIndex === PHOTO_STEP ? (
        <>
          <View style={styles.header}>
            <Text style={styles.stepTitle} accessibilityRole="header">
              プロフィール写真
              <Text style={styles.badge}>　任意・おすすめ</Text>
            </Text>
            <Muted>
              AIマッチングしたお相手は、あなたの写真とプロフィールを見て「いいね」を決めます。
            </Muted>
          </View>
          <Notice>
            {
              "・1枚目は、顔がわかる写真がおすすめです\n・趣味や休日の様子がわかる写真は、会話のきっかけになります\n・運営の確認を通った写真だけを、お相手に表示します"
            }
          </Notice>
          <Card>
            <PhotoManager
              initialPhotos={photos}
              onPick={onPickPhoto}
              onUpload={onUploadPhoto}
              onMakeFirst={onMakeFirstPhoto}
              onRemove={onRemovePhoto}
              onOpenSettings={onOpenSettings}
              onChange={(list) =>
                setUsablePhotos(list.filter((p) => p.reviewStatus !== "rejected").length)
              }
            />
          </Card>
          <Text style={styles.photoCount}>
            {`写真 ${usablePhotos}枚`}
            <Text style={styles.photoCountNote}>
              {usablePhotos >= RICH_PHOTO_COUNT
                ? "（おすすめの枚数です）"
                : `（おすすめは${RICH_PHOTO_COUNT}枚以上。あとから設定でも追加できます）`}
            </Text>
          </Text>
          <Button onPress={() => void finish()} loading={finishing}>
            {alreadyCompleted ? "保存して戻る" : "あなたのAIを作る"}
          </Button>
          {alreadyCompleted ? (
            <>
              <Muted>
                {finishing
                  ? "あなたのAIに、直した内容を反映しています…"
                  : "直した内容は、あなたのAIにも反映します"}
              </Muted>
              <Muted>{AGENT_LIMIT_TEXT.editNote}</Muted>
            </>
          ) : null}
          <Button variant="text" onPress={() => goTo(stepIndex - 1)}>
            戻る
          </Button>
        </>
      ) : null}
    </View>
  );
}

/** じっくり派に向けて、手間がかかることと、それが効くことを最初に伝える（設計判断 135） */
function Intro() {
  const styles = useStyles();
  return (
    <Card>
      <Text style={styles.introTitle} accessibilityRole="header">
        {QUESTIONNAIRE_INTRO.title}
      </Text>
      <Text style={styles.introBody}>{QUESTIONNAIRE_INTRO.body}</Text>
      <Muted>{questionnaireSizeText()}</Muted>
    </Card>
  );
}

const useStyles = makeStyles((colors) => ({
  stack: { gap: space.lg },
  progress: { color: colors.brandStrong, fontSize: font.small, fontWeight: "700" },
  header: { gap: space.xs },
  stepTitle: { color: colors.ink, fontSize: 20, fontWeight: "800" },
  introTitle: { color: colors.ink, fontSize: font.body, fontWeight: "800" },
  introBody: { color: colors.ink, fontSize: font.small, lineHeight: 21 },
  badge: { color: colors.brandStrong, fontSize: 12, fontWeight: "700" },
  questions: { gap: space.xl },
  photoCount: { color: colors.ink, fontSize: font.small, fontWeight: "700", textAlign: "center" },
  photoCountNote: { color: colors.muted, fontWeight: "400" },
}));
