"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { ApiError } from "@sakini/api-client";
import {
  PATHS,
  QUESTIONNAIRE,
  answerSchema,
  isEmptyAnswer,
  type AnswerValue,
  type Answers,
} from "@sakini/shared";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { api } from "@/lib/api-client";
import { PhotoManager, type OwnPhoto } from "./photo-manager";
import { QuestionInput } from "./question-input";

const PHOTO_STEP = QUESTIONNAIRE.length;
const TOTAL_STEPS = QUESTIONNAIRE.length + 1;

export function QuestionnaireWizard({
  userId,
  initialAnswers,
  serviceArea,
  photos,
  alreadyCompleted,
}: {
  userId: string;
  initialAnswers: Answers;
  serviceArea: readonly string[];
  photos: OwnPhoto[];
  alreadyCompleted: boolean;
}) {
  const router = useRouter();
  const [stepIndex, setStepIndex] = useState(0);
  const [answers, setAnswers] = useState<Answers>(initialAnswers);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [nextPath, setNextPath] = useState<string>(PATHS.agent);

  const step = QUESTIONNAIRE[stepIndex];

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

  function finish() {
    router.push(nextPath === PATHS.profile ? PATHS.onboarding : nextPath);
    router.refresh();
  }

  return (
    <div className="space-y-6">
      <p className="text-sm font-bold text-brand-strong">
        {Math.min(stepIndex + 1, TOTAL_STEPS)} / {TOTAL_STEPS}
      </p>

      {step ? (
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
            <h2 className="text-xl font-bold">プロフィール写真（任意）</h2>
            <p className="mt-1 text-sm text-muted">
              運営の確認を通った写真だけを、マッチ提案のときに相手へ表示します。あとから設定画面でも追加できます。
            </p>
          </header>
          <Card>
            <PhotoManager userId={userId} initialPhotos={photos} />
          </Card>
          <div className="space-y-3">
            <Button type="button" onClick={finish}>
              {alreadyCompleted ? "保存して戻る" : "エージェントを作る"}
            </Button>
            <Button type="button" variant="ghost" onClick={() => setStepIndex((i) => i - 1)}>
              戻る
            </Button>
          </div>
        </>
      ) : null}
    </div>
  );
}
