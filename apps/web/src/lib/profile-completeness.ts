import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  COMPLETENESS_QUESTION_IDS,
  profileCompleteness,
  type Completeness,
  type Database,
} from "@sakini/shared";

/** 本人のプロフィールの充実度を読む（写真の確認の状態と、質問票の回答から出す） */
export async function loadProfileCompleteness(
  supabase: SupabaseClient<Database>,
  userId: string,
): Promise<Completeness> {
  const [photos, answers] = await Promise.all([
    supabase.from("photos").select("review_status").eq("user_id", userId),
    supabase
      .from("questionnaire_answers")
      .select("question_id, answer")
      .eq("user_id", userId)
      .in("question_id", [...COMPLETENESS_QUESTION_IDS]),
  ]);
  if (photos.error) throw photos.error;
  if (answers.error) throw answers.error;
  const statuses = (photos.data ?? []).map((p) => p.review_status);
  return profileCompleteness({
    approvedPhotos: statuses.filter((s) => s === "approved").length,
    pendingPhotos: statuses.filter((s) => s === "pending").length,
    answers: Object.fromEntries((answers.data ?? []).map((a) => [a.question_id, a.answer])),
  });
}
