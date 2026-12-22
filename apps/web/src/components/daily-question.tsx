"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { ApiError } from "@sakini/api-client";
import {
  DAILY_QUESTION_TEXT,
  PATHS,
  dailyQuestionNote,
  isEmptyAnswer,
  type AnswerValue,
  type DailyAnswer,
  type DailyQuestionState,
  type Question,
} from "@sakini/shared";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { ChoiceFieldset, ChoiceOption, Field, TextArea } from "@/components/ui/field";
import { api } from "@/lib/api-client";

/**
 * 今日の1問（お相手を待つ日のホーム。設計判断 241）。保存だけを行い、あなたのAIへの反映は毎晩のバッチに任せる
 * （待たせず、作り直しの費用も増やさない）
 */
export function DailyQuestion({ state }: { state: DailyQuestionState }) {
  const [value, setValue] = useState<AnswerValue | undefined>();
  const [saving, setSaving] = useState(false);
  const [answered, setAnswered] = useState(state.kind === "answered");
  const [error, setError] = useState<string | null>(null);
  if (state.kind === "finished") return null;

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (state.kind !== "ask") return;
    if (value === undefined || isEmptyAnswer(value)) {
      setError(DAILY_QUESTION_TEXT.empty);
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await api.saveQuestionnaire({ answers: { [state.question.id]: value } });
      setAnswered(true);
    } catch (e) {
      setError(
        e instanceof ApiError
          ? (e.details?.[state.question.id] ?? e.message)
          : DAILY_QUESTION_TEXT.failed,
      );
    } finally {
      setSaving(false);
    }
  }

  return (
    <Card className="animate-rise space-y-4">
      <h2 className="font-bold text-brand-strong">{DAILY_QUESTION_TEXT.title}</h2>
      {answered || state.kind !== "ask" ? (
        <div role="status" className="space-y-1 text-sm">
          <p className="font-bold">{DAILY_QUESTION_TEXT.answered}</p>
          <p className="text-muted">{DAILY_QUESTION_TEXT.tomorrow}</p>
          <Link
            href={`${PATHS.agent}#daily`}
            className="inline-block pt-1 font-bold text-brand-strong underline"
          >
            {DAILY_QUESTION_TEXT.toAnswers}
          </Link>
        </div>
      ) : (
        <form onSubmit={submit} className="space-y-4">
          <DailyInput question={state.question} value={value} onChange={setValue} />
          {error ? <Alert tone="danger">{error}</Alert> : null}
          <Button type="submit" variant="secondary" loading={saving}>
            {DAILY_QUESTION_TEXT.submit}
          </Button>
          <p className="text-xs text-muted">{dailyQuestionNote(state.question)}</p>
        </form>
      )}
    </Card>
  );
}

/** 日替わりで出るのは、選ぶ質問と文章の質問だけ（都道府県などの重い入力欄を、ホームに読み込まない） */
function DailyInput({
  question,
  value,
  onChange,
}: {
  question: Question;
  value: AnswerValue | undefined;
  onChange: (value: AnswerValue) => void;
}) {
  if (question.type === "text") {
    const id = `q-${question.id}`;
    return (
      <Field id={id} label={question.label} help={question.help}>
        <TextArea
          id={id}
          rows={3}
          value={typeof value === "string" ? value : ""}
          maxLength={question.maxLength}
          placeholder={question.placeholder}
          aria-describedby={question.help ? `${id}-help` : undefined}
          onChange={(e) => onChange(e.target.value)}
        />
      </Field>
    );
  }
  if (question.type !== "single" && question.type !== "multi") return null;
  const multi = question.type === "multi";
  const max = question.type === "multi" ? question.maxSelected : undefined;
  const selected = Array.isArray(value) ? value : typeof value === "string" ? [value] : [];
  return (
    <ChoiceFieldset legend={question.label} help={question.help}>
      <div className="grid gap-2 min-[360px]:grid-cols-2">
        {question.options.map((option) => {
          const checked = selected.includes(option.value);
          return (
            <ChoiceOption
              key={option.value}
              compact
              type={multi ? "checkbox" : "radio"}
              name={question.id}
              value={option.value}
              label={option.label}
              checked={checked}
              disabled={multi && !checked && max !== undefined && selected.length >= max}
              onChange={(isChecked) =>
                onChange(
                  !multi
                    ? option.value
                    : isChecked
                      ? [...selected, option.value]
                      : selected.filter((v) => v !== option.value),
                )
              }
            />
          );
        })}
      </div>
    </ChoiceFieldset>
  );
}

/** 今日の1問のこれまでの答え（あなたのAIの画面）。お相手にも見えるので、本人がいつでも消せる */
export function DailyAnswerList({ answers }: { answers: readonly DailyAnswer[] }) {
  const router = useRouter();
  const [removed, setRemoved] = useState<ReadonlySet<string>>(new Set());
  const [removing, setRemoving] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const shown = answers.filter((a) => !removed.has(a.id));
  if (shown.length === 0) return null;

  async function remove(id: string) {
    setRemoving(id);
    setError(null);
    try {
      await api.saveQuestionnaire({ answers: { [id]: "" } });
      setRemoved((prev) => new Set([...prev, id]));
      router.refresh();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : DAILY_QUESTION_TEXT.failed);
    } finally {
      setRemoving(null);
    }
  }

  return (
    <section id="daily" aria-labelledby="daily-heading" className="mt-6 scroll-mt-20 space-y-3">
      <h2 id="daily-heading" className="text-lg font-bold">
        {DAILY_QUESTION_TEXT.listTitle}
      </h2>
      <p className="text-sm text-muted">{DAILY_QUESTION_TEXT.listNote}</p>
      {error ? <Alert tone="danger">{error}</Alert> : null}
      <ul className="glass divide-y divide-line/70 overflow-hidden rounded-[var(--radius-card)]">
        {shown.map((a) => (
          <li key={a.id} className="flex items-center gap-3 px-4 py-2">
            <span className="min-w-0 flex-1">
              <span className="block text-xs text-muted">{a.label}</span>
              <span className="block font-bold">{a.answer}</span>
            </span>
            <button
              type="button"
              aria-label={`「${a.label}」の答えを消す`}
              disabled={removing !== null}
              onClick={() => void remove(a.id)}
              className="min-h-11 shrink-0 px-2 text-sm font-bold text-muted underline disabled:opacity-50"
            >
              {DAILY_QUESTION_TEXT.remove}
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
