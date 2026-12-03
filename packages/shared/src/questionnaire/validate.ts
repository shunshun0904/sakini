import { z } from "zod";
import { isPrefectureCode } from "../constants/prefectures";
import { ALL_QUESTIONS, findQuestion, type Question } from "./definition";
import { MEANINGLESS_ANSWER_TEXT, isMeaninglessText } from "./meaningless";

export type RangeAnswer = { min: number; max: number };
export type AnswerValue = string | string[] | boolean | RangeAnswer;
export type Answers = Record<string, AnswerValue>;

/** 設問1つ分の回答スキーマ */
export function answerSchema(question: Question): z.ZodType<AnswerValue> {
  switch (question.type) {
    case "text": {
      let schema = z
        .string()
        .trim()
        // 意味のない答え（同じ文字のくり返し・連番・記号だけなど）は、文字数の注意より先に知らせる（設計判断 163）
        .refine((v) => !isMeaninglessText(v), { error: MEANINGLESS_ANSWER_TEXT })
        .max(question.maxLength, {
          error: `${question.maxLength}文字以内で入力してください`,
        });
      const min = question.minLength ?? (question.required ? 1 : 0);
      if (min > 0) {
        schema = schema.min(min, {
          error: min === 1 ? "入力してください" : `${min}文字以上で入力してください`,
        });
      }
      return schema;
    }
    case "single": {
      const values = question.options.map((o) => o.value);
      return z.string().refine((v) => values.includes(v), { error: "選択肢から選んでください" });
    }
    case "multi": {
      const values = question.options.map((o) => o.value);
      const min = question.minSelected ?? (question.required ? 1 : 0);
      let schema = z
        .array(z.string().refine((v) => values.includes(v), { error: "選択肢から選んでください" }))
        .refine((arr) => new Set(arr).size === arr.length, { error: "同じ項目が重複しています" });
      if (question.maxSelected !== undefined) {
        const max = question.maxSelected;
        schema = schema.refine((arr) => arr.length <= max, { error: `${max}つまで選べます` });
      }
      if (min > 0) {
        schema = schema.refine((arr) => arr.length >= min, {
          error: min === 1 ? "1つ以上選んでください" : `${min}つ以上選んでください`,
        });
      }
      return schema;
    }
    case "range": {
      return z
        .object({
          min: z.number().int().min(question.min).max(question.max),
          max: z.number().int().min(question.min).max(question.max),
        })
        .refine((r) => r.min <= r.max, { error: "下限は上限以下にしてください" });
    }
    case "boolean":
      return z.boolean();
    case "prefectures":
      return z
        .array(z.string().refine(isPrefectureCode, { error: "都道府県コードが不正です" }))
        .min(question.required ? 1 : 0, { error: "1つ以上選んでください" })
        .refine((arr) => new Set(arr).size === arr.length, {
          error: "同じ都道府県が重複しています",
        });
  }
}

export type AnswerValidationResult =
  { ok: true; answers: Answers } | { ok: false; errors: Record<string, string> };

/**
 * 回答を検証する（途中保存を許すので、渡された設問だけを検証する）。
 * 未知の設問 id はエラーにする。空文字のテキストは「未回答」として扱い、削除の対象にする。
 */
export function validateAnswers(input: Record<string, unknown>): AnswerValidationResult {
  const answers: Answers = {};
  const errors: Record<string, string> = {};

  for (const [id, raw] of Object.entries(input)) {
    const question = findQuestion(id);
    if (!question) {
      errors[id] = "不明な設問です";
      continue;
    }
    const result = answerSchema(question).safeParse(raw);
    if (result.success) {
      answers[id] = result.data;
    } else {
      errors[id] = result.error.issues[0]?.message ?? "回答の形式が正しくありません";
    }
  }

  return Object.keys(errors).length > 0 ? { ok: false, errors } : { ok: true, answers };
}

/** 回答が「未回答」とみなせるか（空文字・空配列） */
export function isEmptyAnswer(value: unknown): boolean {
  if (value === undefined || value === null) return true;
  if (typeof value === "string") return value.trim() === "";
  if (Array.isArray(value)) return value.length === 0;
  return false;
}

/** 必須設問のうち、まだ正しく回答されていないものの id を返す */
export function missingRequiredQuestions(answers: Readonly<Record<string, unknown>>): string[] {
  return ALL_QUESTIONS.filter((q) => q.required)
    .filter((q) => {
      const value = answers[q.id];
      if (isEmptyAnswer(value)) return true;
      return !answerSchema(q).safeParse(value).success;
    })
    .map((q) => q.id);
}

export function isQuestionnaireComplete(answers: Readonly<Record<string, unknown>>): boolean {
  return missingRequiredQuestions(answers).length === 0;
}
