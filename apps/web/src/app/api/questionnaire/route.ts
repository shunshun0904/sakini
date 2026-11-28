import {
  isEmptyAnswer,
  isInServiceFlow,
  missingRequiredQuestions,
  findQuestion,
  questionnaireSaveRequestSchema,
  resolveNextPath,
  validateAnswers,
  type Database,
  type Json,
  type QuestionnaireSaveResponse,
} from "@sakini/shared";
import { requireRequestAuth } from "@/lib/auth";
import { HttpError, jsonResponse, parseJsonBody, withErrorHandling } from "@/lib/http";
import { loadOnboardingState } from "@/lib/onboarding";
import { enforceRateLimit } from "@/lib/rate-limit";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";

type ProfileUpdate = Database["public"]["Tables"]["profiles"]["Update"];

/**
 * PUT /api/questionnaire：質問票を保存する（途中保存可）。
 *   空の回答は削除する。ニックネーム・性別・希望する性別は profiles の列にも保存する。
 *   必須設問がそろったら questionnaire_completed_at を記録する。
 */
export const PUT = withErrorHandling(async (request: Request) => {
  const { user, supabase } = await requireRequestAuth(request);
  await enforceRateLimit(supabase, "questionnaire");
  const body = await parseJsonBody(request, questionnaireSaveRequestSchema);

  const state = await loadOnboardingState(supabase, user.id);
  if (!state) throw new HttpError("not_found");
  if (!isInServiceFlow(state.profile)) {
    throw new HttpError("precondition_failed", "提供エリア内の居住地の登録が必要です。");
  }

  const toDelete = Object.entries(body.answers)
    .filter(([, value]) => isEmptyAnswer(value))
    .map(([id]) => id);
  const toSave = Object.fromEntries(
    Object.entries(body.answers).filter(([, value]) => !isEmptyAnswer(value)),
  );

  for (const id of toDelete) {
    const question = findQuestion(id);
    if (!question) throw new HttpError("validation_error", undefined, { [id]: "不明な設問です" });
    if (question.required && state.profile.questionnaire_completed_at !== null) {
      throw new HttpError("validation_error", "必須の設問は空にできません。", {
        [id]: "回答してください",
      });
    }
  }

  // 年齢確認の後は性別を変えられない（女性は無料のため。DB のトリガーでも止める）
  if (
    state.profile.age_verified_at !== null &&
    typeof toSave.gender === "string" &&
    toSave.gender !== state.profileRow.gender
  ) {
    throw new HttpError("validation_error", "年齢確認の後は、性別を変えられません。", {
      gender: "年齢確認の後は変えられません。変更が必要な場合はお問い合わせください。",
    });
  }

  const validation = validateAnswers(toSave);
  if (!validation.ok) {
    throw new HttpError("validation_error", "入力内容を確認してください。", validation.errors);
  }

  if (toDelete.length > 0) {
    const { error } = await supabase
      .from("questionnaire_answers")
      .delete()
      .eq("user_id", user.id)
      .in("question_id", toDelete);
    if (error) throw error;
  }

  const rows = Object.entries(validation.answers).map(([questionId, answer]) => ({
    user_id: user.id,
    question_id: questionId,
    answer: answer as NonNullable<Json>,
  }));
  if (rows.length > 0) {
    const { error } = await supabase
      .from("questionnaire_answers")
      .upsert(rows, { onConflict: "user_id,question_id" });
    if (error) throw error;
  }

  // profiles の列にも持つ設問
  const profileUpdate: ProfileUpdate = {};
  for (const [id, value] of Object.entries(validation.answers)) {
    const field = findQuestion(id)?.profileField;
    if (field === "display_name" && typeof value === "string") profileUpdate.display_name = value;
    if (field === "gender" && typeof value === "string") {
      profileUpdate.gender = value as ProfileUpdate["gender"];
    }
    if (field === "seeking_gender" && typeof value === "string") {
      profileUpdate.seeking_gender = value as ProfileUpdate["seeking_gender"];
    }
  }
  if (Object.keys(profileUpdate).length > 0) {
    const { error } = await supabase.from("profiles").update(profileUpdate).eq("user_id", user.id);
    if (error) throw error;
  }

  // 完了の判定はDBに保存された全回答で行う
  const { data: allAnswers, error: loadError } = await supabase
    .from("questionnaire_answers")
    .select("question_id, answer")
    .eq("user_id", user.id);
  if (loadError) throw loadError;
  const answerMap = Object.fromEntries((allAnswers ?? []).map((r) => [r.question_id, r.answer]));
  const missing = missingRequiredQuestions(answerMap);
  const completed = missing.length === 0;

  if (completed && state.profile.questionnaire_completed_at === null) {
    const admin = createSupabaseAdminClient();
    const { error } = await admin
      .from("profiles")
      .update({ questionnaire_completed_at: new Date().toISOString() })
      .eq("user_id", user.id);
    if (error) throw error;
  }

  const after = await loadOnboardingState(supabase, user.id);
  return jsonResponse<QuestionnaireSaveResponse>({
    completed,
    missing,
    next: after ? resolveNextPath(after) : "/onboarding",
  });
});
