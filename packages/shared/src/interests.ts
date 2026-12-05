import { findQuestion, optionLabel } from "./questionnaire/definition";

const interestsQuestion = findQuestion("interests");

/** 趣味の値（travel など）を表示名にする。知らない値は出さない（Web とアプリで共通） */
export function interestLabels(values: readonly string[] | null | undefined): string[] {
  if (!interestsQuestion || !values) return [];
  return values
    .map((v) => optionLabel(interestsQuestion, v))
    .filter((label, i) => label !== values[i]);
}

/** jsonb の理由の配列（あなたの AI の判定の理由。数晩の会話では「AIの感想」）を文字列の配列にする */
export function toReasons(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : [];
}
