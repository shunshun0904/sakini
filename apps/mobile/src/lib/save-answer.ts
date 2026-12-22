import { ApiError } from "@sakini/api-client";
import { DAILY_QUESTION_TEXT, type AnswerValue } from "@sakini/shared";
import type { AppApi } from "./api";

/** 今日の1問の答えを1つだけ保存する（空の文字列なら消す。設計判断 241） */
export async function saveAnswer(
  api: Pick<AppApi, "saveQuestionnaire">,
  questionId: string,
  value: AnswerValue,
): Promise<{ ok: true } | { ok: false; message: string }> {
  try {
    await api.saveQuestionnaire({ answers: { [questionId]: value } });
    return { ok: true };
  } catch (e) {
    return {
      ok: false,
      message:
        e instanceof ApiError ? (e.details?.[questionId] ?? e.message) : DAILY_QUESTION_TEXT.failed,
    };
  }
}
