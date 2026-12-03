"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import { ApiError } from "@sakini/api-client";
import {
  AGENT_LIMIT_TEXT,
  PATHS,
  QUESTIONNAIRE,
  RICH_PHOTO_COUNT,
  answerSchema,
  isEmptyAnswer,
  partnerAreaFor,
  resumeFlowIndex,
  type AnswerValue,
  type Answers,
} from "@sakini/shared";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { api } from "@/lib/api-client";
import { PhotoManager, type OwnPhoto } from "./photo-manager";
import { QuestionFlow } from "./question-flow";
import { QuestionInput } from "./question-input";
import { QuestionnaireThanks } from "./questionnaire-thanks";

const PHOTO_STEP = QUESTIONNAIRE.length;
const TOTAL_STEPS = QUESTIONNAIRE.length + 1;
const PARTNER_AREA_ID = "partner_prefectures";

/**
 * 途中から始める：写真の画面（"photos"）か、設問の id（ホームやマイページの案内から来たとき）。
 * "partner-area" は、お相手の居住地の設問（ホームの「お相手の地域を広げる」から来たとき）。
 */
export type WizardStart = string;

function startQuestionId(start: WizardStart | undefined): string | null {
  if (!start || start === "photos") return null;
  return start === "partner-area" ? PARTNER_AREA_ID : start;
}

function startStepIndex(start: WizardStart | undefined): number {
  if (start === "photos") return PHOTO_STEP;
  const questionId = startQuestionId(start);
  const index = questionId
    ? QUESTIONNAIRE.findIndex((s) => s.questions.some((q) => q.id === questionId))
    : -1;
  return Math.max(0, index);
}

export function QuestionnaireWizard({
  userId,
  initialAnswers,
  serviceArea,
  photos,
  alreadyCompleted,
  homePrefecture,
  start,
  intro,
}: {
  /** 最初の段の上に出す案内（初めて答えるときだけ。設計判断 135） */
  intro?: ReactNode;
  userId: string;
  initialAnswers: Answers;
  serviceArea: readonly string[];
  photos: OwnPhoto[];
  alreadyCompleted: boolean;
  /** 住んでいる都道府県（お相手の居住地の初期値と、まとめて選ぶときの起点） */
  homePrefecture: string | null;
  start?: WizardStart;
}) {
  const router = useRouter();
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
  // すぐの作り直しが1日の上限に当たり、夜の処理に回ったとき（設計判断 153）
  const [deferred, setDeferred] = useState(false);
  const [nextPath, setNextPath] = useState<string>(PATHS.agent);
  // 1問ずつの質問を答え終えて写真へ来たら、上にお礼を出す（設計判断 161）
  const [thanked, setThanked] = useState(false);
  // 初めて答えるときは1問ずつ進め、閉じても答えたところの次から始める（設計判断 136）
  const guided = !alreadyCompleted;
  const [flowIndex, setFlowIndex] = useState(() => resumeFlowIndex(initialAnswers));

  const step = QUESTIONNAIRE[stepIndex];

  // 案内から来たときは、その質問まで画面を送る
  useEffect(() => {
    const questionId = startQuestionId(start);
    if (questionId) {
      document.getElementById(`q-${questionId}`)?.scrollIntoView({ block: "start" });
    }
  }, [start]);

  function setAnswer(id: string, value: AnswerValue) {
    setAnswers((prev) => ({ ...prev, [id]: value }));
    setErrors((prev) => {
      if (!(id in prev)) return prev;
      const rest = { ...prev };
      delete rest[id];
      return rest;
    });
  }

  /** 画面上で検証する（サーバーでも同じスキーマで検証する） */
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
      if (!result.success)
        found[question.id] = result.error.issues[0]?.message ?? "回答を確認してください";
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
    try {
      const result = await api.saveQuestionnaire({ answers: payload });
      setNextPath(result.next);
      setStepIndex((i) => i + 1);
      window.scrollTo({ top: 0 });
    } catch (e) {
      if (e instanceof ApiError) {
        setFormError(e.message);
        if (e.details) setErrors(e.details);
      } else {
        setFormError("保存できませんでした。");
      }
    } finally {
      setSaving(false);
    }
  }

  async function finish() {
    // 質問票を直したときは、あなたのAIを作り直す（変わっていなければ何もしない）。
    // 失敗しても、日次バッチが会話の前に作り直すので、画面は先へ進める。
    // すぐの作り直しが1日の上限に当たったときは、夜の処理で反映することを伝えてから戻る（設計判断 153）
    if (alreadyCompleted && !deferred) {
      setFinishing(true);
      try {
        const result = await api.refreshAgent();
        if (result.deferred) {
          setDeferred(true);
          setFinishing(false);
          return;
        }
      } catch {
        // 日次バッチに任せる
      }
    }
    router.push(nextPath === PATHS.profile ? PATHS.onboarding : nextPath);
    router.refresh();
  }

  return (
    <div className="space-y-6">
      {guided && stepIndex !== PHOTO_STEP ? (
        <>
          {flowIndex === 0 && intro ? intro : null}
          <QuestionFlow
            answers={answers}
            flowIndex={flowIndex}
            serviceArea={serviceArea}
            homePrefecture={homePrefecture}
            onAnswer={setAnswer}
            onMove={setFlowIndex}
            onFinished={(next) => {
              setNextPath(next);
              setThanked(true);
              setStepIndex(PHOTO_STEP);
              window.scrollTo({ top: 0 });
            }}
          />
        </>
      ) : (
        <>
          {stepIndex === 0 && intro ? intro : null}
          {/* 写真の画面のいちばん上（段の数と見出しは離さない） */}
          {thanked && stepIndex === PHOTO_STEP ? <QuestionnaireThanks answers={answers} /> : null}
          <p className="text-sm font-bold text-brand-strong">
            {Math.min(stepIndex + 1, TOTAL_STEPS)} / {TOTAL_STEPS}
          </p>
        </>
      )}

      {step && !guided ? (
        <>
          <header>
            <h2 className="text-xl font-bold">{step.title}</h2>
            <p className="mt-1 text-sm text-muted">{step.description}</p>
          </header>
          <div className="space-y-8">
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
          </div>
          {formError ? <Alert tone="danger">{formError}</Alert> : null}
          <div className="space-y-3">
            <Button type="button" onClick={saveAndNext} loading={saving}>
              {stepIndex === QUESTIONNAIRE.length - 1 ? "保存して写真へ" : "保存して次へ"}
            </Button>
            {stepIndex > 0 ? (
              <Button type="button" variant="ghost" onClick={() => setStepIndex((i) => i - 1)}>
                戻る
              </Button>
            ) : null}
          </div>
        </>
      ) : null}

      {stepIndex === PHOTO_STEP ? (
        <>
          <header>
            <h2 className="flex items-center gap-2 text-xl font-bold">
              プロフィール写真
              <span className="rounded-full bg-brand-soft px-2.5 py-0.5 text-xs text-brand-strong">
                任意・おすすめ
              </span>
            </h2>
            <p className="mt-1 text-sm text-muted">
              AIマッチングしたお相手は、あなたの写真とプロフィールを見て「いいね」を決めます。
            </p>
          </header>
          <ul className="space-y-1.5 rounded-2xl bg-brand-soft/60 px-4 py-3 text-sm">
            <li>・1枚目は、顔がわかる写真がおすすめです</li>
            <li>・趣味や休日の様子がわかる写真は、会話のきっかけになります</li>
            <li>・運営の確認を通った写真だけを、お相手に表示します</li>
          </ul>
          <Card>
            <PhotoManager
              userId={userId}
              initialPhotos={photos}
              onChange={(list) =>
                setUsablePhotos(list.filter((p) => p.reviewStatus !== "rejected").length)
              }
            />
          </Card>
          <p className="text-center text-sm">
            <span className="font-bold">写真 {usablePhotos}枚</span>
            <span className="text-muted">
              {usablePhotos >= RICH_PHOTO_COUNT
                ? "（おすすめの枚数です）"
                : `（おすすめは${RICH_PHOTO_COUNT}枚以上。あとからマイページでも追加できます）`}
            </span>
          </p>
          <div className="space-y-3">
            {deferred ? <Alert tone="info">{AGENT_LIMIT_TEXT.deferred}</Alert> : null}
            <Button type="button" onClick={finish} loading={finishing}>
              {/* 上限に当たったときは保存が済んでいるので、伝えたことを受けて戻るだけ（下の「戻る」は前の段へ） */}
              {alreadyCompleted ? (deferred ? "わかりました" : "保存して戻る") : "あなたのAIを作る"}
            </Button>
            {alreadyCompleted && !deferred ? (
              <>
                <p className="text-center text-xs text-muted">
                  {finishing
                    ? "あなたのAIに、直した内容を反映しています…"
                    : "直した内容は、あなたのAIにも反映します"}
                </p>
                <p className="text-center text-xs text-muted">{AGENT_LIMIT_TEXT.editNote}</p>
              </>
            ) : null}
            <Button type="button" variant="ghost" onClick={() => setStepIndex((i) => i - 1)}>
              戻る
            </Button>
          </div>
        </>
      ) : null}
    </div>
  );
}
